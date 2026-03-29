import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as logs from 'aws-cdk-lib/aws-logs';
import {
  AuroraServerless,
  CommonLayer,
  RestApiService,
  UserAuthService,
  UserService,
  CustomerService,
  InvoiceService,
  RevenueService,
} from '../constructs';
import { getConfig } from '../helpers';

export class DashboardStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    
    const config = getConfig();

    // Create log group for VPC Flow Logs
    const vpcLogGroup = new logs.LogGroup(this, 'VpcFlowLogGroup', {
      logGroupName: '/aws/vpc/flowlogs',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const vpc = new ec2.Vpc(this, 'DashboardVpc', {
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
        },
        {
          cidrMask: 24,
          name: 'Private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        {
          cidrMask: 24,
          name: 'Isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
        },
      ],
      flowLogs: {
        defaultFlowLog: {
          destination: ec2.FlowLogDestination.toCloudWatchLogs(vpcLogGroup),
          trafficType: ec2.FlowLogTrafficType.ALL,
        },
      },
    });

    const userAuth = new UserAuthService(this, 'UserAuthService');

    const aurora = new AuroraServerless(this, 'AuroraServerless', {
      vpc,
      dbName: config.dbName || 'dashboarddb',
      dbUsername: config.dbUsername || 'dbadmin',
    });

    const restApi = new RestApiService(this, 'RestApiService', {
      userPool: userAuth.userPool,
    });

    const { layer: commonLayer } = new CommonLayer(this, 'CommonLayer');

    const serviceProps = {
      restApi,
      cluster: aurora.cluster,
      securityGroup: aurora.securityGroup,
      vpc,
      commonLayer,
    };

    new UserService(this, 'UserService', serviceProps);
    new CustomerService(this, 'CustomerService', serviceProps);
    new InvoiceService(this, 'InvoiceService', serviceProps);
    new RevenueService(this, 'RevenueService', serviceProps);

    new cdk.CfnOutput(this, 'VpcId', {
      value: vpc.vpcId,
      description: 'VPC ID',
    });

    new cdk.CfnOutput(this, 'StackRegion', {
      value: this.region,
      description: 'Deployed Region',
    });
  }
}
