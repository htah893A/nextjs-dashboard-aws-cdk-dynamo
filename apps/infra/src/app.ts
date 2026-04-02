#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { SharedResourcesStack } from './stacks/SharedResourcesStack';
import { NetworkStack } from './stacks/NetworkStack';
import { CognitoStack } from './stacks/CognitoStack';
import { DatabaseStack } from './stacks/DatabaseStack';
import { ApiStack } from './stacks/ApiStack';
import { EcsStack } from './stacks/EcsStack';
import { getConfig } from './helpers/getConfig';

const config = getConfig();

function parseCommaSeparatedList(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const app = new cdk.App();

const env = {
  account: config.awsAccountId,
  region: config.awsRegion,
};

const sharedResourcesStack = new SharedResourcesStack(app, 'DashboardSharedResourcesStack', {
  env,
  description: 'Shared resources for Dashboard Application',
});

const networkStack = new NetworkStack(app, 'DashboardNetworkStack', {
  env,
  description: 'Network infrastructure for Dashboard Application',
  cidr: process.env.VPC_CIDR || '10.0.0.0/16',
  maxAzs: parseInt(process.env.VPC_MAX_AZS || '2'),
});

const cognitoStack = new CognitoStack(app, 'DashboardCognitoStack', {
  env,
  description: 'User authentication for Dashboard Application',
  additionalOAuthCallbackUrls: parseCommaSeparatedList(process.env.COGNITO_OAUTH_CALLBACK_URLS),
  additionalOAuthLogoutUrls: parseCommaSeparatedList(process.env.COGNITO_OAUTH_LOGOUT_URLS),
});

const databaseStack = new DatabaseStack(app, 'DashboardDatabaseStack', {
  env,
  vpc: networkStack.vpc,
  lambdaSecurityGroup: networkStack.securityGroups.lambda,
  dbName: config.dbName || 'dashboarddb',
  dbUsername: config.dbUsername || 'dbadmin',
  description: 'Database infrastructure for Dashboard Application',
});

const apiStack = new ApiStack(app, 'DashboardApiStack', {
  env,
  vpc: networkStack.vpc,
  userPool: cognitoStack.userPool,
  dbSecret: databaseStack.secret,
  proxyEndpoint: databaseStack.proxyEndpoint,
  securityGroup: networkStack.securityGroups.lambda,
  commonLayer: sharedResourcesStack.commonLayer,
  logGroup: networkStack.logGroup,
  corsOrigins: ['http://localhost:3000'],
  description: 'API Gateway for Dashboard Application',
});

databaseStack.addDependency(networkStack);
databaseStack.addDependency(sharedResourcesStack);

apiStack.addDependency(networkStack);
apiStack.addDependency(cognitoStack);
apiStack.addDependency(databaseStack);
apiStack.addDependency(sharedResourcesStack);

const ecsStack = new EcsStack(app, 'DashboardEcsStack', {
  env,
  description: 'ECS Fargate hosting for Next.js Dashboard',
  vpc: networkStack.vpc,
  readLambdaArns: apiStack.readLambdaArns,
  cognitoUserPoolId: cognitoStack.userPool.userPoolId,
  oauthClientId: cognitoStack.oauthClient.userPoolClientId,
  cognitoDomainPrefix: `dashboard-app-${config.awsAccountId}`,
  apiEndpoint: apiStack.restApiService.restApi.url,
  lambdaFunctionNames: apiStack.lambdaFunctionNames,
  domainName: process.env.WEB_DOMAIN || 'dashboard.testapps24.com',
  hostedZoneId: process.env.HOSTED_ZONE_ID || 'Z02399901OAZZ6ALVER07',
  zoneName: process.env.ZONE_NAME || 'testapps24.com',
});

ecsStack.addDependency(networkStack);
ecsStack.addDependency(apiStack);
ecsStack.addDependency(cognitoStack);

cdk.Tags.of(app).add('Project', 'DashboardApp');
cdk.Tags.of(app).add('ManagedBy', 'AWS-CDK');
cdk.Tags.of(app).add('Environment', process.env.ENVIRONMENT || 'production');
cdk.Tags.of(app).add('Owner', 'Engineering');
cdk.Tags.of(app).add('CostCenter', 'Engineering');
