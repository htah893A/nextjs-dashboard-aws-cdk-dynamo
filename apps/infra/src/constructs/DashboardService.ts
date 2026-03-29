import { Construct } from 'constructs';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { IServiceProps, setupServiceRoutes } from '../helpers';
import { RestApiService } from './RestApiService';

export class DashboardService extends Construct {
  public lambdaFunctions: lambdaNodeJs.NodejsFunction[];

  constructor(scope: Construct, id: string, props: IServiceProps) {
    super(scope, id);

    const restApi = props.restApi as RestApiService;
    const dashboardResource = restApi.restApi.root.addResource('dashboard');
    const latestInvoicesResource = dashboardResource.addResource('latest-invoices');
    const cardDataResource = dashboardResource.addResource('card-data');
    const filteredInvoicesResource = dashboardResource.addResource('filtered-invoices');
    const invoicesPagesResource = dashboardResource.addResource('invoices-pages');
    const filteredCustomersResource = dashboardResource.addResource('filtered-customers');

    this.lambdaFunctions = setupServiceRoutes(this, 'Dashboard', props, [
      { name: 'GetLatestInvoicesLambda', handler: 'getLatestInvoices', resource: latestInvoicesResource, httpMethod: 'GET', lambdaRelPath: 'dashboard/index.ts' },
      { name: 'GetCardDataLambda', handler: 'getCardData', resource: cardDataResource, httpMethod: 'GET', lambdaRelPath: 'dashboard/index.ts' },
      { name: 'GetFilteredInvoicesLambda', handler: 'getFilteredInvoices', resource: filteredInvoicesResource, httpMethod: 'GET', lambdaRelPath: 'dashboard/index.ts' },
      { name: 'GetInvoicesPagesLambda', handler: 'getInvoicesPages', resource: invoicesPagesResource, httpMethod: 'GET', lambdaRelPath: 'dashboard/index.ts' },
      { name: 'GetFilteredCustomersLambda', handler: 'getFilteredCustomers', resource: filteredCustomersResource, httpMethod: 'GET', lambdaRelPath: 'dashboard/index.ts' },
    ]);
  }
}
