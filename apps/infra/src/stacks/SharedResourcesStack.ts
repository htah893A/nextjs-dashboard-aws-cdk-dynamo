import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as path from 'path';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface SharedResourcesStackProps extends cdk.StackProps {}

export class SharedResourcesStack extends cdk.Stack {
  public readonly commonLayer: lambda.LayerVersion;

  constructor(scope: Construct, id: string, props?: SharedResourcesStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;

    this.commonLayer = new lambda.LayerVersion(this, 'CommonLayer', {
      layerVersionName: 'DashboardApp-CommonLayer',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../../../packages/lambdas/layers/common')),
      compatibleRuntimes: [lambda.Runtime.NODEJS_20_X, lambda.Runtime.NODEJS_18_X],
      description: 'Common dependencies for Dashboard Lambda functions',
    });

    new ssm.StringParameter(this, 'CommonLayerArnParameter', {
      parameterName: `${paramPrefix}/CommonLayerArn`,
      stringValue: this.commonLayer.layerVersionArn,
      description: 'Common Lambda Layer ARN for shared dependencies',
    });

    new ssm.StringParameter(this, 'ParameterPrefixParameter', {
      parameterName: `${paramPrefix}/ParameterPrefix`,
      stringValue: paramPrefix,
      description: 'Common parameter prefix for all SSM parameters',
    });

    new cdk.CfnOutput(this, 'CommonLayerArn', {
      value: this.commonLayer.layerVersionArn,
      description: 'Common Lambda Layer ARN',
      exportName: `${this.stackName}-CommonLayerArn`,
    });

    new cdk.CfnOutput(this, 'ParameterPrefix', {
      value: paramPrefix,
      description: 'Common parameter prefix',
      exportName: `${this.stackName}-ParameterPrefix`,
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'SharedResources');
  }
}
