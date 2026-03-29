import { Construct } from 'constructs';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { IServiceProps, setupServiceRoutes } from '../helpers';
import { RestApiService } from './RestApiService';

export class CustomerService extends Construct {
  public lambdaFunctions: lambdaNodeJs.NodejsFunction[];

  constructor(scope: Construct, id: string, props: IServiceProps) {
    super(scope, id);

    const restApi = props.restApi as RestApiService;
    const customerByIdResource = restApi.customersResource.addResource('{id}');

    this.lambdaFunctions = setupServiceRoutes(this, 'Customer', props, [
      { name: 'GetCustomersLambda', handler: 'getCustomers', resource: restApi.customersResource, httpMethod: 'GET', lambdaRelPath: 'customers/index.ts' },
      { name: 'CreateCustomerLambda', handler: 'createCustomer', resource: restApi.customersResource, httpMethod: 'POST', lambdaRelPath: 'customers/index.ts' },
      { name: 'GetCustomerByIdLambda', handler: 'getCustomerById', resource: customerByIdResource, httpMethod: 'GET', lambdaRelPath: 'customers/index.ts' },
      { name: 'UpdateCustomerLambda', handler: 'updateCustomer', resource: customerByIdResource, httpMethod: 'PUT', lambdaRelPath: 'customers/index.ts' },
      { name: 'DeleteCustomerLambda', handler: 'deleteCustomer', resource: customerByIdResource, httpMethod: 'DELETE', lambdaRelPath: 'customers/index.ts' },
    ]);
  }
}
