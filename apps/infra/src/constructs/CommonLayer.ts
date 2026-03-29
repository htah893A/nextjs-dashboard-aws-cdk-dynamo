import { Construct } from 'constructs';
import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { lambdasDirPath } from '../helpers';
import * as path from 'path';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export class CommonLayer extends Construct {
  public readonly layer: lambda.LayerVersion;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    this.layer = new lambda.LayerVersion(this, 'CommonLayer', {
      layerVersionName: 'DashboardCommonLayer',
      description: 'Common dependencies for Dashboard Lambda functions',
      code: lambda.Code.fromAsset(path.join(lambdasDirPath, 'layers/common')),
      compatibleRuntimes: [lambda.Runtime.NODEJS_20_X],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    new ssm.StringParameter(this, 'CommonLayerArnParameter', {
      parameterName: `${SSM_PARAM_PREFIX}/CommonLayerArn`,
      description: 'Common Lambda Layer ARN',
      stringValue: this.layer.layerVersionArn,
    });
  }
}
