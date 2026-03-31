import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';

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
  dbSecret: secretsmanager.ISecret;
  proxyEndpoint: string;
  securityGroup: ec2.SecurityGroup;
  commonLayer: lambda.ILayerVersion;
  corsOrigins?: string[];
  logGroup?: logs.ILogGroup;
}

export class ApiStack extends cdk.Stack {
  public readonly restApiService: RestApiService;
  public readonly readLambdaArns: string[];
  public readonly lambdaFunctionNames: Record<string, string>;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;

    const proxyEndpoint = props.proxyEndpoint;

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
      dbSecretArn: props.dbSecret.secretArn,
      proxyEndpoint,
      securityGroup: props.securityGroup,
      vpc: props.vpc,
      commonLayer: props.commonLayer,
    };

    new UserService(this, 'UserService', serviceProps);
    const customerService = new CustomerService(this, 'CustomerService', serviceProps);
    const invoiceService = new InvoiceService(this, 'InvoiceService', serviceProps);
    const revenueService = new RevenueService(this, 'RevenueService', serviceProps);
    const dashboardService = new DashboardService(this, 'DashboardService', serviceProps);

    new SeedService(this, 'SeedService', {
      dbSecretArn: props.dbSecret.secretArn,
      proxyEndpoint,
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

    // Export Lambda function names for direct invocation from Next.js Server Components
    this.lambdaFunctionNames = {
      GET_REVENUE: revenueService.lambdaFunctions[0].functionName,
      GET_LATEST_INVOICES: dashboardService.lambdaFunctions[0].functionName,
      GET_CARD_DATA: dashboardService.lambdaFunctions[1].functionName,
      GET_FILTERED_INVOICES: dashboardService.lambdaFunctions[2].functionName,
      GET_INVOICES_PAGES: dashboardService.lambdaFunctions[3].functionName,
      GET_INVOICE_BY_ID: invoiceService.lambdaFunctions[2].functionName,
      GET_CUSTOMERS: customerService.lambdaFunctions[0].functionName,
      GET_FILTERED_CUSTOMERS: dashboardService.lambdaFunctions[4].functionName,
    };

    // Collect read Lambda ARNs for direct invocation IAM grants
    this.readLambdaArns = [
      ...revenueService.lambdaFunctions.map(fn => fn.functionArn),
      ...dashboardService.lambdaFunctions.map(fn => fn.functionArn),
      ...customerService.lambdaFunctions.map(fn => fn.functionArn),
      invoiceService.lambdaFunctions[2].functionArn, // GetInvoiceById
    ];

    for (const [key, value] of Object.entries(this.lambdaFunctionNames)) {
      new ssm.StringParameter(this, `Lambda${key}Parameter`, {
        parameterName: `${paramPrefix}/Lambda/${key}`,
        description: `Lambda function name for ${key}`,
        stringValue: value,
      });

      new cdk.CfnOutput(this, `Lambda${key}FunctionName`, {
        value,
        description: `Lambda function name for ${key}`,
      });
    }

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'API');
  }
}
