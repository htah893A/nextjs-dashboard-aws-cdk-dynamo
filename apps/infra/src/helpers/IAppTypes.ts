import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import { RestApiService } from '../constructs/RestApiService';

export type IAppConfig = {
  awsAccountId: string;
  awsRegion: string;
  domain?: string;
  apiSubdomain?: string;
  webSubdomain?: string;
  alarmEmail?: string;
  monthlyBudgetLimit?: number;
  dbName?: string;
  dbUsername?: string;
};

export interface IServiceProps extends cdk.StackProps {
  restApi: RestApiService;
  cluster: rds.DatabaseCluster;
  proxyEndpoint: string;
  securityGroup: ec2.SecurityGroup;
  vpc: ec2.IVpc;
  commonLayer?: lambda.ILayerVersion;
}

export interface IRouteMapping {
  name: string;
  handler: string;
  resource: apigateway.Resource;
  httpMethod: string;
  lambdaRelPath: string;
}
