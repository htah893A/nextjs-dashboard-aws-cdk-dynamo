import { Construct } from 'constructs';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { IServiceProps, setupServiceRoutes } from '../helpers';
import { RestApiService } from './RestApiService';

export class RevenueService extends Construct {
  public lambdaFunctions: lambdaNodeJs.NodejsFunction[];

  constructor(scope: Construct, id: string, props: IServiceProps) {
    super(scope, id);

    const restApi = props.restApi as RestApiService;
    const revenueByMonthResource = restApi.revenueResource.addResource('{month}');

    this.lambdaFunctions = setupServiceRoutes(this, 'Revenue', props, [
      { name: 'GetRevenueLambda', handler: 'getRevenue', resource: restApi.revenueResource, httpMethod: 'GET', lambdaRelPath: 'revenue/index.ts' },
      { name: 'UpsertRevenueLambda', handler: 'upsertRevenue', resource: restApi.revenueResource, httpMethod: 'POST', lambdaRelPath: 'revenue/index.ts' },
      { name: 'GetRevenueByMonthLambda', handler: 'getRevenueByMonth', resource: revenueByMonthResource, httpMethod: 'GET', lambdaRelPath: 'revenue/index.ts' },
      { name: 'DeleteRevenueLambda', handler: 'deleteRevenue', resource: revenueByMonthResource, httpMethod: 'DELETE', lambdaRelPath: 'revenue/index.ts' },
    ]);
  }
}
