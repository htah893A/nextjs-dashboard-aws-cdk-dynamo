import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53Targets from 'aws-cdk-lib/aws-route53-targets';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface EcsStackProps extends cdk.StackProps {
  vpc: ec2.IVpc;
  readLambdaArns: string[];
  cognitoUserPoolId: string;
  oauthClientId: string;
  cognitoDomainPrefix: string;
  apiEndpoint: string;
  lambdaFunctionNames: Record<string, string>;
  domainName: string;
  hostedZoneId: string;
  zoneName: string;
}

export class EcsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: EcsStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;
    const appUrl = `https://${props.domainName}`;

    const webSecrets = new secretsmanager.Secret(this, 'WebSecrets', {
      secretName: 'DashboardApp/web-secrets',
      description: 'Sensitive env vars for the Next.js ECS service',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          AUTH_SECRET: 'CHANGE_ME',
          COGNITO_CLIENT_SECRET: 'CHANGE_ME',
        }),
        generateStringKey: '_placeholder',
      },
    });

    const repository = new ecr.Repository(this, 'WebAppRepo', {
      repositoryName: 'dashboard-web',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
      lifecycleRules: [{ maxImageCount: 5 }],
    });

    const cluster = new ecs.Cluster(this, 'Cluster', {
      vpc: props.vpc,
      clusterName: 'dashboard-cluster',
      containerInsights: true,
    });

    const taskDef = new ecs.FargateTaskDefinition(this, 'TaskDef', {
      cpu: 512,
      memoryLimitMiB: 1024,
    });

    taskDef.taskRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: props.readLambdaArns,
      }),
    );

    const logGroup = new logs.LogGroup(this, 'WebLogGroup', {
      logGroupName: '/ecs/dashboard-web',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const container = taskDef.addContainer('web', {
      image: ecs.ContainerImage.fromEcrRepository(repository, 'latest'),
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'web' }),
      environment: {
        NODE_ENV: 'production',
        AWS_REGION: this.region,
        AUTH_URL: appUrl,
        COGNITO_USER_POOL_ID: props.cognitoUserPoolId,
        COGNITO_CLIENT_ID: props.oauthClientId,
        COGNITO_DOMAIN_PREFIX: props.cognitoDomainPrefix,
        API_ENDPOINT: props.apiEndpoint,
        ...Object.fromEntries(
          Object.entries(props.lambdaFunctionNames).map(([k, v]) => [`LAMBDA_${k}`, v]),
        ),
      },
      secrets: {
        AUTH_SECRET: ecs.Secret.fromSecretsManager(webSecrets, 'AUTH_SECRET'),
        COGNITO_CLIENT_SECRET: ecs.Secret.fromSecretsManager(webSecrets, 'COGNITO_CLIENT_SECRET'),
      },
      healthCheck: {
        command: ['CMD-SHELL', 'wget -q --spider http://localhost:3000/login || exit 1'],
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        retries: 3,
        startPeriod: cdk.Duration.seconds(60),
      },
    });

    container.addPortMappings({ containerPort: 3000 });

    // DNS + TLS
    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: props.hostedZoneId,
      zoneName: props.zoneName,
    });

    const certificate = new acm.Certificate(this, 'Cert', {
      domainName: props.domainName,
      validation: acm.CertificateValidation.fromDns(hostedZone),
    });

    // ALB
    const alb = new elbv2.ApplicationLoadBalancer(this, 'ALB', {
      vpc: props.vpc,
      internetFacing: true,
      loadBalancerName: 'dashboard-web-alb',
    });

    // HTTP → HTTPS redirect
    alb.addListener('HttpListener', {
      port: 80,
      defaultAction: elbv2.ListenerAction.redirect({
        protocol: 'HTTPS',
        port: '443',
        permanent: true,
      }),
    });

    // HTTPS listener
    const httpsListener = alb.addListener('HttpsListener', {
      port: 443,
      certificates: [certificate],
    });

    // Fargate service
    const service = new ecs.FargateService(this, 'Service', {
      cluster,
      taskDefinition: taskDef,
      desiredCount: 2,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      circuitBreaker: { enable: true, rollback: true },
      serviceName: 'dashboard-web',
    });

    httpsListener.addTargets('EcsTarget', {
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [service],
      healthCheck: {
        path: '/login',
        healthyHttpCodes: '200-399',
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
      stickinessCookieDuration: cdk.Duration.days(1),
    });

    // Route 53 alias
    new route53.ARecord(this, 'AliasRecord', {
      zone: hostedZone,
      recordName: props.domainName,
      target: route53.RecordTarget.fromAlias(
        new route53Targets.LoadBalancerTarget(alb),
      ),
    });

    // Auto-scaling
    const scaling = service.autoScaleTaskCount({
      minCapacity: 2,
      maxCapacity: 6,
    });

    scaling.scaleOnCpuUtilization('CpuScaling', {
      targetUtilizationPercent: 70,
      scaleInCooldown: cdk.Duration.seconds(60),
      scaleOutCooldown: cdk.Duration.seconds(60),
    });

    scaling.scaleOnMemoryUtilization('MemoryScaling', {
      targetUtilizationPercent: 80,
      scaleInCooldown: cdk.Duration.seconds(60),
      scaleOutCooldown: cdk.Duration.seconds(60),
    });

    // Outputs
    new ssm.StringParameter(this, 'EcrRepoUriParam', {
      parameterName: `${paramPrefix}/EcrRepoUri`,
      stringValue: repository.repositoryUri,
    });

    new cdk.CfnOutput(this, 'AppUrl', {
      value: appUrl,
      description: 'Application URL',
    });

    new cdk.CfnOutput(this, 'LoadBalancerDNS', {
      value: alb.loadBalancerDnsName,
    });

    new cdk.CfnOutput(this, 'EcrRepositoryUri', {
      value: repository.repositoryUri,
    });

    new cdk.CfnOutput(this, 'ClusterName', {
      value: cluster.clusterName,
    });

    new cdk.CfnOutput(this, 'ServiceName', {
      value: service.serviceName,
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'ECS');
  }
}
