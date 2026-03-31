import * as path from 'path';
import * as fs from 'fs';
import { Construct } from 'constructs';
import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { lambdasDirPath, projectRootPath } from './appPaths';
import { IServiceProps, IRouteMapping } from './IAppTypes';

export type ILambdaWrapperProps = {
  lambdaRelPath: string;
  handler: string;
  initialPolicy: Array<iam.PolicyStatement>;
  environment?: Record<string, string>;
  timeout?: number;
  memorySize?: number;
  layers?: lambda.ILayerVersion[];
  vpc?: ec2.IVpc;
  securityGroups?: ec2.ISecurityGroup[];
};

export const createNodeJsLambda = (
  scope: Construct,
  lambdaName: string,
  { 
    lambdaRelPath, 
    handler, 
    initialPolicy, 
    environment,
    timeout = 30,
    memorySize = 512,
    layers,
    vpc,
    securityGroups,
  }: ILambdaWrapperProps,
) => {
  const lambdaPath = path.join(lambdasDirPath, lambdaRelPath);

  if (!fs.existsSync(lambdaPath)) {
    throw new Error(`Lambda path does not exist: ${lambdaPath}`);
  }

  const bundling: lambdaNodeJs.BundlingOptions = {
    minify: true,
    sourceMap: true,
    externalModules: ['aws-sdk', '@aws-sdk/*', 'pg-native'],
    nodeModules: ['pg'],
  };

  return new lambdaNodeJs.NodejsFunction(scope, lambdaName, {
    entry: lambdaPath,
    handler,
    environment,
    initialPolicy,
    bundling,
    runtime: lambda.Runtime.NODEJS_20_X,
    timeout: cdk.Duration.seconds(timeout),
    memorySize,
    layers,
    vpc,
    securityGroups,
    depsLockFilePath: path.join(projectRootPath, 'pnpm-lock.yaml'),
    projectRoot: projectRootPath,
  });
};

export const setupServiceRoutes = (
  scope: Construct,
  serviceName: string,
  props: IServiceProps,
  routes: IRouteMapping[],
): lambdaNodeJs.NodejsFunction[] => {
  const { restApi, cluster, securityGroup, vpc, commonLayer, proxyEndpoint } = props;

  if (!cluster.secret) {
    throw new Error('Database cluster does not have a secret');
  }

  const environment = {
    DB_SECRET_ARN: cluster.secret.secretArn,
    DB_HOST: proxyEndpoint,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'http://localhost:3000',
    NODE_ENV: process.env.NODE_ENV || 'production',
  };

  const layers = commonLayer ? [commonLayer] : undefined;

  return routes.map(({ name, handler, resource, httpMethod, lambdaRelPath }) => {
    const fn = createNodeJsLambda(scope, name, {
      lambdaRelPath,
      handler,
      initialPolicy: [],
      environment,
      layers,
      vpc,
      securityGroups: [securityGroup],
    });

    fn.addToRolePolicy(
      new cdk.aws_iam.PolicyStatement({
        actions: ['secretsmanager:GetSecretValue'],
        resources: [cluster.secret!.secretArn],
      }),
    );

    cluster.connections.allowFrom(fn, ec2.Port.tcp(5432));

    restApi.addLambdaMethod({ resource, httpMethod, lambda: fn });

    return fn;
  });
};
