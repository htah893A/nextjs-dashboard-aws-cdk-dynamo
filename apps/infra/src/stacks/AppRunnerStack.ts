import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as apprunner from 'aws-cdk-lib/aws-apprunner';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface AppRunnerStackProps extends cdk.StackProps {
  readLambdaArns: string[];
  cognitoUserPoolId: string;
  oauthClientId: string;
  cognitoDomainPrefix: string;
  apiEndpoint: string;
  lambdaFunctionNames: Record<string, string>;
  domainName: string;
}

export class AppRunnerStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AppRunnerStackProps) {
    super(scope, id, props);

    const appUrl = `https://${props.domainName}`;

    // Secrets Manager for sensitive env vars
    const webSecrets = new secretsmanager.Secret(this, 'WebSecrets', {
      secretName: 'DashboardApp/web-secrets',
      description: 'Sensitive env vars for the Next.js App Runner service',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          AUTH_SECRET: 'CHANGE_ME',
          COGNITO_CLIENT_SECRET: 'CHANGE_ME',
        }),
        generateStringKey: '_placeholder',
      },
    });

    // ECR repository
    const repository = new ecr.Repository(this, 'WebAppRepo', {
      repositoryName: 'dashboard-web',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
      lifecycleRules: [{ maxImageCount: 5 }],
    });

    // Access role — App Runner pulls from ECR with this
    const accessRole = new iam.Role(this, 'AccessRole', {
      assumedBy: new iam.ServicePrincipal('build.apprunner.amazonaws.com'),
    });
    repository.grantPull(accessRole);

    // Instance role — the running container uses this
    const instanceRole = new iam.Role(this, 'InstanceRole', {
      assumedBy: new iam.ServicePrincipal('tasks.apprunner.amazonaws.com'),
    });

    instanceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: props.readLambdaArns,
      }),
    );

    webSecrets.grantRead(instanceRole);

    // Environment variables (non-sensitive)
    const envVars: Record<string, string> = {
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
    };

    // App Runner service
    const service = new apprunner.CfnService(this, 'Service', {
      serviceName: 'dashboard-web',
      sourceConfiguration: {
        authenticationConfiguration: {
          accessRoleArn: accessRole.roleArn,
        },
        autoDeploymentsEnabled: true,
        imageRepository: {
          imageIdentifier: `${repository.repositoryUri}:latest`,
          imageRepositoryType: 'ECR',
          imageConfiguration: {
            port: '3000',
            runtimeEnvironmentVariables: Object.entries(envVars).map(([name, value]) => ({
              name,
              value,
            })),
            runtimeEnvironmentSecrets: [
              {
                name: 'AUTH_SECRET',
                value: `${webSecrets.secretArn}:AUTH_SECRET::`,
              },
              {
                name: 'COGNITO_CLIENT_SECRET',
                value: `${webSecrets.secretArn}:COGNITO_CLIENT_SECRET::`,
              },
            ],
          },
        },
      },
      instanceConfiguration: {
        cpu: '0.5 vCPU',
        memory: '1 GB',
        instanceRoleArn: instanceRole.roleArn,
      },
      healthCheckConfiguration: {
        protocol: 'HTTP',
        path: '/login',
        interval: 10,
        timeout: 5,
        healthyThreshold: 1,
        unhealthyThreshold: 3,
      },
      autoScalingConfigurationArn: new apprunner.CfnAutoScalingConfiguration(
        this,
        'AutoScaling',
        {
          autoScalingConfigurationName: 'dashboard-web-scaling',
          minSize: 1,
          maxSize: 6,
          maxConcurrency: 100,
        },
      ).attrAutoScalingConfigurationArn,
    });

    // SSM + Outputs
    new ssm.StringParameter(this, 'EcrRepoUriParam', {
      parameterName: `${SSM_PARAM_PREFIX}/EcrRepoUri`,
      stringValue: repository.repositoryUri,
    });

    new ssm.StringParameter(this, 'AppRunnerServiceArn', {
      parameterName: `${SSM_PARAM_PREFIX}/AppRunnerServiceArn`,
      stringValue: service.attrServiceArn,
    });

    new cdk.CfnOutput(this, 'AppUrl', {
      value: appUrl,
      description: 'Application URL (custom domain)',
    });

    new cdk.CfnOutput(this, 'ServiceUrl', {
      value: `https://${service.attrServiceUrl}`,
      description: 'App Runner default URL',
    });

    new cdk.CfnOutput(this, 'EcrRepositoryUri', {
      value: repository.repositoryUri,
    });

    new cdk.CfnOutput(this, 'CustomDomainSetup', {
      value: `aws apprunner associate-custom-domain --service-arn ${service.attrServiceArn} --domain-name ${props.domainName} --no-enable-www-subdomain`,
      description: 'Run this command after deploy to associate your custom domain',
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'AppRunner');
  }
}
