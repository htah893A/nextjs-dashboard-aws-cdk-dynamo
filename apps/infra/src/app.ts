#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { SharedResourcesStack } from './stacks/SharedResourcesStack';
import { NetworkStack } from './stacks/NetworkStack';
import { CognitoStack } from './stacks/CognitoStack';
import { DatabaseStack } from './stacks/DatabaseStack';
import { ApiStack } from './stacks/ApiStack';
import { AmplifyHostingStack } from './stacks/AmplifyHostingStack';
import { getConfig } from './helpers/getConfig';

const config = getConfig();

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
});

const databaseStack = new DatabaseStack(app, 'DashboardDatabaseStack', {
  env,
  vpc: networkStack.vpc,
  securityGroup: networkStack.securityGroups.database,
  lambdaSecurityGroup: networkStack.securityGroups.lambda,
  dbName: config.dbName || 'dashboarddb',
  dbUsername: config.dbUsername || 'dbadmin',
  description: 'Database infrastructure for Dashboard Application',
});

const apiStack = new ApiStack(app, 'DashboardApiStack', {
  env,
  vpc: networkStack.vpc,
  userPool: cognitoStack.userPool,
  cluster: databaseStack.cluster,
  proxyEndpoint: databaseStack.proxy.endpoint,
  securityGroup: networkStack.securityGroups.lambda,
  commonLayer: sharedResourcesStack.commonLayer,
  logGroup: networkStack.logGroup,
  corsOrigins: ['http://localhost:3000'],
  description: 'API Gateway for Dashboard Application',
});

// Amplify Hosting — only created when GITHUB_REPOSITORY is set
const githubRepo = process.env.GITHUB_REPOSITORY;
if (githubRepo) {
  const amplifyStack = new AmplifyHostingStack(app, 'DashboardAmplifyStack', {
    env,
    repository: githubRepo,
    oauthToken: cdk.SecretValue.secretsManager('github-token'),
    userPool: cognitoStack.userPool,
    oauthClient: cognitoStack.oauthClient,
    apiEndpoint: apiStack.restApiService.restApi.url,
    readLambdaArns: apiStack.readLambdaArns,
    lambdaFunctionNames: apiStack.lambdaFunctionNames,
    branch: process.env.AMPLIFY_BRANCH || 'main',
    description: 'Amplify Hosting for Dashboard Application',
  });

  amplifyStack.addDependency(apiStack);
  amplifyStack.addDependency(cognitoStack);
}

databaseStack.addDependency(networkStack);
databaseStack.addDependency(sharedResourcesStack);

apiStack.addDependency(networkStack);
apiStack.addDependency(cognitoStack);
apiStack.addDependency(databaseStack);
apiStack.addDependency(sharedResourcesStack);

cdk.Tags.of(app).add('Project', 'DashboardApp');
cdk.Tags.of(app).add('ManagedBy', 'AWS-CDK');
cdk.Tags.of(app).add('Environment', process.env.ENVIRONMENT || 'production');
cdk.Tags.of(app).add('Owner', 'Engineering');
cdk.Tags.of(app).add('CostCenter', 'Engineering');
