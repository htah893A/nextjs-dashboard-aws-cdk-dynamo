import { Construct } from 'constructs';
import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { createNodeJsLambda } from '../helpers';

export interface SeedServiceProps {
  dbSecretArn: string;
  proxyEndpoint: string;
  securityGroup: ec2.SecurityGroup;
  vpc: ec2.IVpc;
  commonLayer?: lambda.ILayerVersion;
}

export class SeedService extends Construct {
  public readonly seedFunction: lambdaNodeJs.NodejsFunction;

  constructor(scope: Construct, id: string, props: SeedServiceProps) {
    super(scope, id);

    const { vpc, commonLayer } = props;

    this.seedFunction = createNodeJsLambda(this, 'SeedLambda', {
      lambdaRelPath: 'seed/index.ts',
      handler: 'handler',
      initialPolicy: [
        new cdk.aws_iam.PolicyStatement({
          actions: ['secretsmanager:GetSecretValue'],
          resources: [props.dbSecretArn],
        }),
      ],
      environment: {
        DB_SECRET_ARN: props.dbSecretArn,
        DB_HOST: props.proxyEndpoint,
      },
      timeout: 60,
      layers: commonLayer ? [commonLayer] : undefined,
      vpc,
      securityGroups: [props.securityGroup],
    });

    new cdk.CfnOutput(this, 'SeedFunctionName', {
      value: this.seedFunction.functionName,
      description: 'Seed Lambda function name',
    });
  }
}
