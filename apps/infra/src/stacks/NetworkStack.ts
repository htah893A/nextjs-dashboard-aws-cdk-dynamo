import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface NetworkStackProps extends cdk.StackProps {
  cidr?: string;
  maxAzs?: number;
}

export class NetworkStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly securityGroups: {
    [key: string]: ec2.SecurityGroup;
  };
  public readonly logGroup: logs.LogGroup;

  constructor(scope: Construct, id: string, props?: NetworkStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;

    this.logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: '/aws/dashboard-app',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.vpc = new ec2.Vpc(this, 'VPC', {
      ipAddresses: ec2.IpAddresses.cidr(props?.cidr || '10.0.0.0/16'),
      maxAzs: props?.maxAzs || 2,
      vpcName: 'dashboard-vpc',
      subnetConfiguration: [
        {
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
        {
          name: 'Private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 24,
        },
        {
          name: 'Isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
      natGateways: 1,
      flowLogs: {
        defaultFlowLog: {
          destination: ec2.FlowLogDestination.toCloudWatchLogs(this.logGroup),
          trafficType: ec2.FlowLogTrafficType.ALL,
        },
      },
    });

    this.securityGroups = {
      api: new ec2.SecurityGroup(this, 'ApiSecurityGroup', {
        vpc: this.vpc,
        description: 'Security group for API Gateway and Lambda functions',
        allowAllOutbound: true,
        securityGroupName: 'dashboard-api-sg',
      }),

      database: new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
        vpc: this.vpc,
        description: 'Security group for Aurora database',
        allowAllOutbound: false,
        securityGroupName: 'dashboard-db-sg',
      }),

      lambda: new ec2.SecurityGroup(this, 'LambdaSecurityGroup', {
        vpc: this.vpc,
        description: 'Security group for Lambda functions',
        allowAllOutbound: true,
        securityGroupName: 'dashboard-lambda-sg',
      }),

      ecs: new ec2.SecurityGroup(this, 'EcsSecurityGroup', {
        vpc: this.vpc,
        description: 'Security group for ECS Fargate tasks',
        allowAllOutbound: true,
        securityGroupName: 'dashboard-ecs-sg',
      }),
    };

    this.securityGroups.database.addIngressRule(
      this.securityGroups.lambda,
      ec2.Port.tcp(5432),
      'Allow Lambda to access Aurora database',
    );

    new ssm.StringParameter(this, 'VpcIdParameter', {
      parameterName: `${paramPrefix}/VpcId`,
      description: 'VPC ID',
      stringValue: this.vpc.vpcId,
    });

    new ssm.StringParameter(this, 'ApiSecurityGroupIdParameter', {
      parameterName: `${paramPrefix}/ApiSecurityGroupId`,
      description: 'API Security Group ID',
      stringValue: this.securityGroups.api.securityGroupId,
    });

    new ssm.StringParameter(this, 'DatabaseSecurityGroupIdParameter', {
      parameterName: `${paramPrefix}/DatabaseSecurityGroupId`,
      description: 'Database Security Group ID',
      stringValue: this.securityGroups.database.securityGroupId,
    });

    new ssm.StringParameter(this, 'LambdaSecurityGroupIdParameter', {
      parameterName: `${paramPrefix}/LambdaSecurityGroupId`,
      description: 'Lambda Security Group ID',
      stringValue: this.securityGroups.lambda.securityGroupId,
    });

    new ssm.StringParameter(this, 'LogGroupNameParameter', {
      parameterName: `${paramPrefix}/LogGroupName`,
      description: 'Log Group Name',
      stringValue: this.logGroup.logGroupName,
    });

    new cdk.CfnOutput(this, 'VpcId', {
      value: this.vpc.vpcId,
      description: 'VPC ID',
      exportName: `${this.stackName}-VpcId`,
    });

    new cdk.CfnOutput(this, 'LogGroupName', {
      value: this.logGroup.logGroupName,
      description: 'Log Group Name',
      exportName: `${this.stackName}-LogGroupName`,
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'Network');
  }
}
