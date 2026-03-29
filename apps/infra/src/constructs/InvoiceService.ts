import { Construct } from 'constructs';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { IServiceProps, setupServiceRoutes } from '../helpers';
import { RestApiService } from './RestApiService';

export class InvoiceService extends Construct {
  public lambdaFunctions: lambdaNodeJs.NodejsFunction[];

  constructor(scope: Construct, id: string, props: IServiceProps) {
    super(scope, id);

    const restApi = props.restApi as RestApiService;
    const invoiceByIdResource = restApi.invoicesResource.addResource('{id}');

    this.lambdaFunctions = setupServiceRoutes(this, 'Invoice', props, [
      { name: 'GetInvoicesLambda', handler: 'getInvoices', resource: restApi.invoicesResource, httpMethod: 'GET', lambdaRelPath: 'invoices/index.ts' },
      { name: 'CreateInvoiceLambda', handler: 'createInvoice', resource: restApi.invoicesResource, httpMethod: 'POST', lambdaRelPath: 'invoices/index.ts' },
      { name: 'GetInvoiceByIdLambda', handler: 'getInvoiceById', resource: invoiceByIdResource, httpMethod: 'GET', lambdaRelPath: 'invoices/index.ts' },
      { name: 'UpdateInvoiceLambda', handler: 'updateInvoice', resource: invoiceByIdResource, httpMethod: 'PUT', lambdaRelPath: 'invoices/index.ts' },
      { name: 'DeleteInvoiceLambda', handler: 'deleteInvoice', resource: invoiceByIdResource, httpMethod: 'DELETE', lambdaRelPath: 'invoices/index.ts' },
    ]);
  }
}
