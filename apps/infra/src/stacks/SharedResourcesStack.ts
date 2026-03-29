import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as path from 'path';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface SharedResourcesStackProps extends cdk.StackProps {}

export class SharedResourcesStack extends cdk.Stack {
  public readonly commonLayer: lambda.LayerVersion;
  public readonly secretsManagerAccessPolicy: iam.ManagedPolicy;
  public readonly ssmParameterAccessPolicy: iam.ManagedPolicy;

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

    this.secretsManagerAccessPolicy = new iam.ManagedPolicy(this, 'SecretsManagerAccessPolicy', {
      managedPolicyName: 'DashboardApp-SecretsManagerAccess',
      description: 'Common policy for Secrets Manager access across Lambda functions',
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['secretsmanager:GetSecretValue'],
          resources: [`arn:aws:secretsmanager:${this.region}:${this.account}:secret:*`],
        }),
      ],
    });

    this.ssmParameterAccessPolicy = new iam.ManagedPolicy(this, 'SSMParameterAccessPolicy', {
      managedPolicyName: 'DashboardApp-SSMParameterAccess',
      description: 'Common policy for SSM parameter access',
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['ssm:GetParameter', 'ssm:GetParameters'],
          resources: [`arn:aws:ssm:${this.region}:${this.account}:parameter${paramPrefix}/*`],
        }),
      ],
    });

    new ssm.StringParameter(this, 'SecretsManagerAccessPolicyArnParameter', {
      parameterName: `${paramPrefix}/Policies/SecretsManagerAccessPolicyArn`,
      stringValue: this.secretsManagerAccessPolicy.managedPolicyArn,
      description: 'Common Secrets Manager access policy ARN',
    });

    new ssm.StringParameter(this, 'SSMParameterAccessPolicyArnParameter', {
      parameterName: `${paramPrefix}/Policies/SSMParameterAccessPolicyArn`,
      stringValue: this.ssmParameterAccessPolicy.managedPolicyArn,
      description: 'Common SSM parameter access policy ARN',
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
