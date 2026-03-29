import { Construct } from 'constructs';
import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as logs from 'aws-cdk-lib/aws-logs';

export interface IRestApiServiceProps extends cdk.StackProps {
  apiUrl?: string;
  webUrl?: string;
  certificate?: acm.ICertificate;
  zone?: route53.IHostedZone;
  userPool: cognito.UserPool;
  logGroup?: logs.ILogGroup;
}

export class RestApiService extends Construct {
  public restApi: apigateway.RestApi;
  public authorizer: apigateway.CognitoUserPoolsAuthorizer;
  public requestValidator: apigateway.RequestValidator;
  public usersResource: apigateway.Resource;
  public customersResource: apigateway.Resource;
  public invoicesResource: apigateway.Resource;
  public revenueResource: apigateway.Resource;

  constructor(
    scope: Construct,
    id: string,
    { apiUrl, webUrl, certificate, zone, userPool, logGroup }: IRestApiServiceProps,
  ) {
    super(scope, id);

    const allowedOrigins = webUrl ? [`https://${webUrl}`] : [];
    if (process.env.NODE_ENV !== 'production' && process.env.ENVIRONMENT !== 'production') {
      allowedOrigins.push('http://localhost:3000');
    }

    // Create access log group if not provided
    const accessLogGroup = logGroup || new logs.LogGroup(this, 'ApiAccessLogGroup', {
      logGroupName: '/aws/apigateway/dashboard-api-access',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.restApi = new apigateway.RestApi(this, 'RestApi', {
      restApiName: 'Dashboard API',
      description: 'Dashboard Application API',
      deployOptions: {
        stageName: 'api',
        tracingEnabled: true,
        loggingLevel: apigateway.MethodLoggingLevel.INFO,
        dataTraceEnabled: true,
        metricsEnabled: true,
        accessLogDestination: new apigateway.LogGroupLogDestination(accessLogGroup),
        accessLogFormat: apigateway.AccessLogFormat.jsonWithStandardFields({
          caller: true,
          httpMethod: true,
          ip: true,
          protocol: true,
          requestTime: true,
          resourcePath: true,
          responseLength: true,
          status: true,
          user: true,
        }),
      },
      defaultCorsPreflightOptions: {
        allowOrigins: allowedOrigins,
        allowMethods: apigateway.Cors.ALL_METHODS,
        allowHeaders: [
          'Content-Type',
          'Authorization',
          'X-Amz-Date',
          'X-Api-Key',
          'X-Amz-Security-Token',
        ],
        allowCredentials: true,
      },
      endpointConfiguration: {
        types: [apigateway.EndpointType.REGIONAL],
      },
    });

    if (certificate && zone && apiUrl) {
      const domainName = new apigateway.DomainName(this, 'ApiDomainName', {
        domainName: apiUrl,
        certificate,
        endpointType: apigateway.EndpointType.REGIONAL,
        securityPolicy: apigateway.SecurityPolicy.TLS_1_2,
      });

      new apigateway.BasePathMapping(this, 'ApiBasePathMapping', {
        domainName,
        restApi: this.restApi,
      });

      new route53.ARecord(this, 'ApiAliasRecord', {
        zone,
        recordName: apiUrl,
        target: route53.RecordTarget.fromAlias(
          new cdk.aws_route53_targets.ApiGatewayDomain(domainName),
        ),
      });
    }

    this.authorizer = new apigateway.CognitoUserPoolsAuthorizer(
      this,
      'CognitoAuthorizer',
      {
        cognitoUserPools: [userPool],
        identitySource: 'method.request.header.Authorization',
        authorizerName: 'CognitoAuthorizer',
      },
    );

    this.requestValidator = new apigateway.RequestValidator(
      this,
      'SharedRequestValidator',
      {
        restApi: this.restApi,
        validateRequestBody: true,
        validateRequestParameters: true,
      },
    );

    this.usersResource = this.restApi.root.addResource('users');
    this.customersResource = this.restApi.root.addResource('customers');
    this.invoicesResource = this.restApi.root.addResource('invoices');
    this.revenueResource = this.restApi.root.addResource('revenue');

    new cdk.CfnOutput(this, 'ApiGatewayUrl', {
      value: this.restApi.url,
      description: 'API Gateway URL',
    });
  }

  public addLambdaMethod({
    resource,
    httpMethod,
    lambda,
    isPublic = false,
    requestModel,
  }: {
    resource: apigateway.Resource;
    httpMethod: string;
    lambda: lambda.Function;
    isPublic?: boolean;
    requestModel?: apigateway.Model;
  }) {
    const methodOptions: apigateway.MethodOptions = {
      authorizer: isPublic ? undefined : this.authorizer,
      authorizationType: isPublic
        ? apigateway.AuthorizationType.NONE
        : apigateway.AuthorizationType.COGNITO,
      requestValidator: this.requestValidator,
      ...(requestModel && {
        requestModels: {
          'application/json': requestModel,
        },
      }),
    };

    resource.addMethod(
      httpMethod,
      new apigateway.LambdaIntegration(lambda, {
        proxy: true,
        allowTestInvoke: true,
      }),
      methodOptions,
    );
  }
}
