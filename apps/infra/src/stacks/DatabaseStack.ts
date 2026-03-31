import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface DatabaseStackProps extends cdk.StackProps {
  vpc: ec2.IVpc;
  securityGroup: ec2.ISecurityGroup;
  lambdaSecurityGroup: ec2.ISecurityGroup;
  dbName?: string;
  dbUsername?: string;
}

export class DatabaseStack extends cdk.Stack {
  public readonly cluster: rds.DatabaseCluster;
  public readonly proxy: rds.DatabaseProxy;
  public readonly secret: secretsmanager.ISecret;

  constructor(scope: Construct, id: string, props: DatabaseStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;
    const dbName = props.dbName || 'dashboarddb';
    const dbUsername = props.dbUsername || 'dbadmin';

    const engine = rds.DatabaseClusterEngine.auroraPostgres({
      version: rds.AuroraPostgresEngineVersion.VER_16_6,
    });

    this.cluster = new rds.DatabaseCluster(this, 'AuroraCluster', {
      engine,
      iamAuthentication: true,
      vpc: props.vpc,
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      },
      securityGroups: [props.securityGroup],
      defaultDatabaseName: dbName,
      credentials: rds.Credentials.fromGeneratedSecret(dbUsername, {
        secretName: `${dbName}/${dbUsername}/credentials`,
      }),
      serverlessV2MinCapacity: 0.5,
      serverlessV2MaxCapacity: 4,
      writer: rds.ClusterInstance.serverlessV2('writer', {
        publiclyAccessible: false,
        enablePerformanceInsights: true,
        performanceInsightRetention: rds.PerformanceInsightRetention.DEFAULT,
      }),
      readers: [
        rds.ClusterInstance.serverlessV2('reader', {
          scaleWithWriter: true,
          publiclyAccessible: false,
          enablePerformanceInsights: true,
          performanceInsightRetention: rds.PerformanceInsightRetention.DEFAULT,
        }),
      ],
      backup: {
        retention: cdk.Duration.days(7),
        preferredWindow: '03:00-04:00',
      },
      preferredMaintenanceWindow: 'sun:04:00-sun:05:00',
      storageEncrypted: true,
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
      cloudwatchLogsExports: ['postgresql'],
      cloudwatchLogsRetention: cdk.aws_logs.RetentionDays.ONE_MONTH,
    });

    if (!this.cluster.secret) {
      throw new Error('Database secret was not created');
    }

    this.secret = this.cluster.secret;

    // RDS Proxy — pools connections across all Lambda instances
    this.proxy = new rds.DatabaseProxy(this, 'RdsProxy', {
      proxyTarget: rds.ProxyTarget.fromCluster(this.cluster),
      secrets: [this.secret],
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [props.securityGroup],
      dbProxyName: 'dashboard-proxy',
      requireTLS: true,
      idleClientTimeout: cdk.Duration.minutes(5),
      maxConnectionsPercent: 90,
      maxIdleConnectionsPercent: 10,
    });

    // Allow Lambda SG to connect to the proxy
    this.proxy.connections.allowFrom(
      props.lambdaSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow Lambda to connect via RDS Proxy',
    );

    new ssm.StringParameter(this, 'ClusterEndpointParameter', {
      parameterName: `${paramPrefix}/ClusterEndpoint`,
      description: 'Aurora Cluster Endpoint',
      stringValue: this.cluster.clusterEndpoint.hostname,
    });

    new ssm.StringParameter(this, 'ProxyEndpointParameter', {
      parameterName: `${paramPrefix}/ProxyEndpoint`,
      description: 'RDS Proxy Endpoint',
      stringValue: this.proxy.endpoint,
    });

    new ssm.StringParameter(this, 'SecretArnParameter', {
      parameterName: `${paramPrefix}/SecretArn`,
      description: 'Database Credentials Secret ARN',
      stringValue: this.secret.secretArn,
    });

    new ssm.StringParameter(this, 'DatabaseNameParameter', {
      parameterName: `${paramPrefix}/DatabaseName`,
      description: 'Database Name',
      stringValue: dbName,
    });

    new cdk.CfnOutput(this, 'ClusterEndpoint', {
      value: this.cluster.clusterEndpoint.hostname,
      description: 'Aurora Cluster Endpoint (direct — use proxy instead)',
      exportName: `${this.stackName}-ClusterEndpoint`,
    });

    new cdk.CfnOutput(this, 'ProxyEndpoint', {
      value: this.proxy.endpoint,
      description: 'RDS Proxy Endpoint (use this for Lambda connections)',
      exportName: `${this.stackName}-ProxyEndpoint`,
    });

    new cdk.CfnOutput(this, 'SecretArn', {
      value: this.secret.secretArn,
      description: 'Database Credentials Secret ARN',
      exportName: `${this.stackName}-SecretArn`,
    });

    new cdk.CfnOutput(this, 'DatabaseName', {
      value: dbName,
      description: 'Database Name',
      exportName: `${this.stackName}-DatabaseName`,
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'Database');
  }
}
