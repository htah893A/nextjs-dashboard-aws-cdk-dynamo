import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface AmplifyHostingStackProps extends cdk.StackProps {
  repository: string;
  oauthToken: cdk.SecretValue;
  userPool: cognito.UserPool;
  oauthClient: cognito.UserPoolClient;
  apiEndpoint: string;
  readLambdaArns: string[];
  lambdaFunctionNames: Record<string, string>;
  branch?: string;
}

export class AmplifyHostingStack extends cdk.Stack {
  public readonly app: amplify.CfnApp;
  public readonly defaultDomain: string;

  constructor(scope: Construct, id: string, props: AmplifyHostingStackProps) {
    super(scope, id, props);

    const branch = props.branch ?? 'main';
    const paramPrefix = SSM_PARAM_PREFIX;

    // Store AUTH_SECRET in Secrets Manager so Amplify can resolve it at deploy time
    const authSecret = new secretsmanager.Secret(this, 'NextAuthSecret', {
      secretName: `${paramPrefix}/AuthSecret`,
      description: 'NextAuth AUTH_SECRET for session encryption',
      generateSecretString: {
        excludePunctuation: true,
        passwordLength: 48,
      },
    });

    // Service role for Amplify's SSR compute
    const serviceRole = new iam.Role(this, 'AmplifyServiceRole', {
      assumedBy: new iam.ServicePrincipal('amplify.amazonaws.com'),
      description: 'Amplify Hosting service role for DashboardApp',
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('AdministratorAccess-Amplify'),
      ],
    });

    // Grant direct Lambda invocation for Server Component reads
    serviceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: props.readLambdaArns,
      }),
    );

    // Build environment variables — all wired via CDK, no manual Console steps
    const environmentVariables: amplify.CfnApp.EnvironmentVariableProperty[] = [
      // Plain values from other stacks
      { name: 'API_ENDPOINT', value: props.apiEndpoint },
      // Use APP_AWS_REGION because AWS doesn't allow env vars starting with AWS_ prefix
      { name: 'APP_AWS_REGION', value: this.region },
      { name: 'COGNITO_USER_POOL_ID', value: props.userPool.userPoolId },
      { name: 'COGNITO_CLIENT_ID', value: props.oauthClient.userPoolClientId },

      // Secrets via CloudFormation dynamic references — resolved at deploy time,
      // never stored in plaintext in the template
      {
        name: 'AUTH_SECRET',
        value: `{{resolve:secretsmanager:${authSecret.secretName}}}`,
      },
      {
        name: 'COGNITO_CLIENT_SECRET',
        value: props.oauthClient.userPoolClientSecret.unsafeUnwrap(),
      },

      // Lambda function names for direct invocation
      ...Object.entries(props.lambdaFunctionNames).map(([key, value]) => ({
        name: `LAMBDA_${key}`,
        value,
      })),

      // Amplify build config
      { name: 'AMPLIFY_MONOREPO_APP_ROOT', value: 'apps/web' },
      { name: '_CUSTOM_IMAGE', value: 'amplify:al2023' },
    ];

    this.app = new amplify.CfnApp(this, 'AmplifyApp', {
      name: 'DashboardApp',
      repository: props.repository,
      accessToken: props.oauthToken.unsafeUnwrap(),
      iamServiceRole: serviceRole.roleArn,
      platform: 'WEB_COMPUTE',
      buildSpec: cdk.Fn.sub(`version: 1
applications:
  - appRoot: apps/web
    frontend:
      phases:
        preBuild:
          commands:
            - npm install -g pnpm@9
            - cd ../.. && pnpm install --frozen-lockfile
            - cd ../.. && pnpm --filter @dashboard-app/types build
        build:
          commands:
            - cd ../.. && pnpm --filter @dashboard-app/web exec next build
      artifacts:
        baseDirectory: .next
        files:
          - '**/*'
      cache:
        paths:
          - ../../node_modules/**/*
          - .next/cache/**/*
`),
      environmentVariables,
    });

    new amplify.CfnBranch(this, 'MainBranch', {
      appId: this.app.attrAppId,
      branchName: branch,
      enableAutoBuild: true,
      framework: 'Next.js - SSR',
      stage: 'PRODUCTION',
    });

    // The default Amplify domain: https://<branch>.<appId>.amplifyapp.com
    this.defaultDomain = `${branch}.${this.app.attrDefaultDomain}`;

    // SSM outputs
    new ssm.StringParameter(this, 'AmplifyAppIdParameter', {
      parameterName: `${paramPrefix}/AmplifyAppId`,
      description: 'Amplify App ID',
      stringValue: this.app.attrAppId,
    });

    new ssm.StringParameter(this, 'AmplifyDomainParameter', {
      parameterName: `${paramPrefix}/AmplifyDomain`,
      description: 'Amplify default domain',
      stringValue: this.defaultDomain,
    });

    new cdk.CfnOutput(this, 'AmplifyAppId', {
      value: this.app.attrAppId,
      description: 'Amplify App ID',
    });

    new cdk.CfnOutput(this, 'AmplifyDefaultDomain', {
      value: `https://${this.defaultDomain}`,
      description: 'Amplify default URL',
    });

    new cdk.CfnOutput(this, 'PostDeployNote', {
      value: [
        'After first deploy, update Cognito OAuth client:',
        `1. Callback URL: https://${this.defaultDomain}/api/auth/callback/cognito`,
        `2. Logout URL: https://${this.defaultDomain}`,
      ].join(' | '),
      description: 'Post-deployment configuration steps',
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'Hosting');
  }
}
