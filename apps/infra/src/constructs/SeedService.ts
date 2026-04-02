import { Construct } from 'constructs';
import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { createNodeJsLambda } from '../helpers';

export interface SeedServiceProps {
  table: dynamodb.ITable;
  commonLayer?: lambda.ILayerVersion;
}

export class SeedService extends Construct {
  public readonly seedFunction: lambdaNodeJs.NodejsFunction;

  constructor(scope: Construct, id: string, props: SeedServiceProps) {
    super(scope, id);

    this.seedFunction = createNodeJsLambda(this, 'SeedLambda', {
      lambdaRelPath: 'seed/index.ts',
      handler: 'handler',
      initialPolicy: [],
      environment: {
        TABLE_NAME: props.table.tableName,
      },
      timeout: 60,
      layers: props.commonLayer ? [props.commonLayer] : undefined,
    });

    props.table.grantReadWriteData(this.seedFunction);

    new cdk.CfnOutput(this, 'SeedFunctionName', {
      value: this.seedFunction.functionName,
      description: 'Seed Lambda function name',
    });
  }
}
