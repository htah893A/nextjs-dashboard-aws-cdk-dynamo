import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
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
};

export interface IServiceProps extends cdk.StackProps {
  restApi: RestApiService;
  table: dynamodb.ITable;
  commonLayer?: lambda.ILayerVersion;
}

export interface IRouteMapping {
  name: string;
  handler: string;
  resource: apigateway.Resource;
  httpMethod: string;
  lambdaRelPath: string;
}
