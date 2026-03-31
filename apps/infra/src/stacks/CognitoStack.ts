import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { SSM_PARAM_PREFIX } from '../utils/constants';

export interface CognitoStackProps extends cdk.StackProps {
  /**
   * Extra allowed OAuth redirect URLs (e.g. Vercel). Must include the full path
   * `https://<host>/api/auth/callback/cognito`. Set via env `COGNITO_OAUTH_CALLBACK_URLS` (comma-separated).
   */
  additionalOAuthCallbackUrls?: string[];
  /**
   * Extra sign-out redirect URLs (e.g. `https://<host>/`). Comma-separated env: `COGNITO_OAUTH_LOGOUT_URLS`.
   */
  additionalOAuthLogoutUrls?: string[];
}

export class CognitoStack extends cdk.Stack {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly oauthClient: cognito.UserPoolClient;
  public readonly identityPool: cognito.CfnIdentityPool;
  public readonly authenticatedRole: iam.Role;
  public readonly unauthenticatedRole: iam.Role;

  constructor(scope: Construct, id: string, props?: CognitoStackProps) {
    super(scope, id, props);

    const paramPrefix = SSM_PARAM_PREFIX;

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `Dashboard-Users-${cdk.Stack.of(this).account}`,
      selfSignUpEnabled: true,
      signInAliases: {
        email: true,
        username: true,
      },
      autoVerify: {
        email: true,
      },
      standardAttributes: {
        email: {
          required: true,
          mutable: true,
        },
      },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    this.userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool: this.userPool,
      userPoolClientName: 'DashboardApp-WebClient',
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
      generateSecret: false,
      preventUserExistenceErrors: true,
    });

    const cognitoDomain = this.userPool.addDomain('CognitoDomain', {
      cognitoDomain: {
        domainPrefix: `dashboard-app-${cdk.Stack.of(this).account}`,
      },
    });

    const callbackUrls = [
      'http://localhost:3000/api/auth/callback/cognito',
      ...(props?.additionalOAuthCallbackUrls ?? []),
    ];
    const logoutUrls = ['http://localhost:3000', ...(props?.additionalOAuthLogoutUrls ?? [])];

    this.oauthClient = new cognito.UserPoolClient(this, 'OAuthClient', {
      userPool: this.userPool,
      userPoolClientName: 'DashboardApp-OAuthClient',
      generateSecret: true,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [
          cognito.OAuthScope.OPENID,
          cognito.OAuthScope.EMAIL,
          cognito.OAuthScope.PROFILE,
        ],
        callbackUrls,
        logoutUrls,
      },
      supportedIdentityProviders: [
        cognito.UserPoolClientIdentityProvider.COGNITO,
      ],
      preventUserExistenceErrors: true,
    });

    this.identityPool = new cognito.CfnIdentityPool(this, 'IdentityPool', {
      identityPoolName: 'DashboardApp',
      allowUnauthenticatedIdentities: false,
      cognitoIdentityProviders: [
        {
          clientId: this.userPoolClient.userPoolClientId,
          providerName: this.userPool.userPoolProviderName,
        },
      ],
    });

    this.authenticatedRole = new iam.Role(this, 'AuthenticatedRole', {
      roleName: 'DashboardApp-Auth',
      assumedBy: new iam.FederatedPrincipal(
        'cognito-identity.amazonaws.com',
        {
          StringEquals: {
            'cognito-identity.amazonaws.com:aud': this.identityPool.ref,
          },
          'ForAnyValue:StringLike': {
            'cognito-identity.amazonaws.com:amr': 'authenticated',
          },
        },
        'sts:AssumeRoleWithWebIdentity'
      ),
    });

    this.unauthenticatedRole = new iam.Role(this, 'UnauthenticatedRole', {
      roleName: 'DashboardApp-Unauth',
      assumedBy: new iam.FederatedPrincipal(
        'cognito-identity.amazonaws.com',
        {
          StringEquals: {
            'cognito-identity.amazonaws.com:aud': this.identityPool.ref,
          },
          'ForAnyValue:StringLike': {
            'cognito-identity.amazonaws.com:amr': 'unauthenticated',
          },
        },
        'sts:AssumeRoleWithWebIdentity'
      ),
    });

    new cognito.CfnIdentityPoolRoleAttachment(this, 'IdentityPoolRoleAttachment', {
      identityPoolId: this.identityPool.ref,
      roles: {
        authenticated: this.authenticatedRole.roleArn,
        unauthenticated: this.unauthenticatedRole.roleArn,
      },
    });

    new ssm.StringParameter(this, 'UserPoolIdParameter', {
      parameterName: `${paramPrefix}/UserPoolId`,
      description: 'Cognito User Pool ID',
      stringValue: this.userPool.userPoolId,
    });

    new ssm.StringParameter(this, 'UserPoolClientIdParameter', {
      parameterName: `${paramPrefix}/UserPoolClientId`,
      description: 'Cognito User Pool Client ID',
      stringValue: this.userPoolClient.userPoolClientId,
    });

    new ssm.StringParameter(this, 'IdentityPoolIdParameter', {
      parameterName: `${paramPrefix}/IdentityPoolId`,
      description: 'Cognito Identity Pool ID',
      stringValue: this.identityPool.ref,
    });

    new cdk.CfnOutput(this, 'UserPoolId', {
      value: this.userPool.userPoolId,
      description: 'Cognito User Pool ID',
      exportName: `${this.stackName}-UserPoolId`,
    });

    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: this.userPoolClient.userPoolClientId,
      description: 'Cognito User Pool Client ID',
      exportName: `${this.stackName}-UserPoolClientId`,
    });

    new cdk.CfnOutput(this, 'OAuthClientId', {
      value: this.oauthClient.userPoolClientId,
      description: 'Cognito OAuth Client ID (for NextAuth)',
      exportName: `${this.stackName}-OAuthClientId`,
    });

    new cdk.CfnOutput(this, 'CognitoDomain', {
      value: cognitoDomain.domainName,
      description: 'Cognito Domain Prefix',
      exportName: `${this.stackName}-CognitoDomain`,
    });

    new cdk.CfnOutput(this, 'IdentityPoolId', {
      value: this.identityPool.ref,
      description: 'Cognito Identity Pool ID',
      exportName: `${this.stackName}-IdentityPoolId`,
    });

    cdk.Tags.of(this).add('Project', 'DashboardApp');
    cdk.Tags.of(this).add('Component', 'Authentication');
  }
}
