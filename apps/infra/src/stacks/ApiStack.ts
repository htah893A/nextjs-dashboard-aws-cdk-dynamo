import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';

import {
  RestApiService,
  UserService,
  CustomerService,
  InvoiceService,
  RevenueService,
  SeedService,
  DashboardService,
} from '../constructs';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface ApiStackProps extends cdk.StackProps {
  vpc: ec2.IVpc;
  userPool: cognito.UserPool;
  cluster: rds.DatabaseCluster;
  securityGroup: ec2.SecurityGroup;
  commonLayer: lambda.ILayerVersion;
  corsOrigins?: string[];
  logGroup?: logs.ILogGroup;
}

export class ApiStack extends cdk.Stack {
  public readonly restApiService: RestApiService;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;

    // CloudWatch logging for API Gateway
    const apiGatewayCloudWatchRole = new iam.Role(
      this,
      'ApiGatewayCloudWatchRole',
      {
        assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
        managedPolicies: [
          iam.ManagedPolicy.fromAwsManagedPolicyName(
            'service-role/AmazonAPIGatewayPushToCloudWatchLogs',
          ),
        ],
      },
    );

    new apigateway.CfnAccount(this, 'ApiGatewayAccount', {
      cloudWatchRoleArn: apiGatewayCloudWatchRole.roleArn,
    });

    // REST API via construct
    this.restApiService = new RestApiService(this, 'RestApiService', {
      userPool: props.userPool,
      logGroup: props.logGroup,
    });

    // Usage plan and API key
    const usagePlan = this.restApiService.restApi.addUsagePlan(
      'DefaultUsagePlan',
      {
        name: 'Dashboard-DefaultPlan',
        description: 'Default usage plan with rate limiting',
        throttle: {
          rateLimit: 100,
          burstLimit: 200,
        },
        quota: {
          limit: 10000,
          period: apigateway.Period.DAY,
        },
      },
    );

    const apiKey = this.restApiService.restApi.addApiKey('DefaultApiKey', {
      description: 'Default API key for rate limiting',
    });

    usagePlan.addApiKey(apiKey);
    usagePlan.addApiStage({
      stage: this.restApiService.restApi.deploymentStage,
    });

    // Service constructs
    const serviceProps = {
      restApi: this.restApiService,
      cluster: props.cluster,
      securityGroup: props.securityGroup,
      vpc: props.vpc,
      commonLayer: props.commonLayer,
    };

    new UserService(this, 'UserService', serviceProps);
    new CustomerService(this, 'CustomerService', serviceProps);
    new InvoiceService(this, 'InvoiceService', serviceProps);
    new RevenueService(this, 'RevenueService', serviceProps);
    new DashboardService(this, 'DashboardService', serviceProps);

    new SeedService(this, 'SeedService', {
      cluster: props.cluster,
      securityGroup: props.securityGroup,
      vpc: props.vpc,
      commonLayer: props.commonLayer,
    });

    // SSM parameters
    new ssm.StringParameter(this, 'ApiEndpointParameter', {
      parameterName: `${paramPrefix}/ApiEndpoint`,
      description: 'API Gateway endpoint URL',
      stringValue: this.restApiService.restApi.url,
    });

    new ssm.StringParameter(this, 'ApiIdParameter', {
      parameterName: `${paramPrefix}/ApiId`,
      description: 'API Gateway ID',
      stringValue: this.restApiService.restApi.restApiId,
    });

    new ssm.StringParameter(this, 'ApiStageNameParameter', {
      parameterName: `${paramPrefix}/ApiStageName`,
      description: 'API Gateway stage name',
      stringValue: this.restApiService.restApi.deploymentStage.stageName,
    });

    new cdk.CfnOutput(this, 'ApiEndpoint', {
      value: this.restApiService.restApi.url,
      description: 'API Gateway endpoint URL',
      exportName: `${this.stackName}-ApiEndpoint`,
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'API');
  }
}
