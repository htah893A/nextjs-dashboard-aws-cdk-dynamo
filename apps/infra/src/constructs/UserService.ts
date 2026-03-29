import { Construct } from 'constructs';
import * as lambdaNodeJs from 'aws-cdk-lib/aws-lambda-nodejs';
import { IServiceProps, setupServiceRoutes } from '../helpers';
import { RestApiService } from './RestApiService';

export class UserService extends Construct {
  public lambdaFunctions: lambdaNodeJs.NodejsFunction[];

  constructor(scope: Construct, id: string, props: IServiceProps) {
    super(scope, id);

    const restApi = props.restApi as RestApiService;
    const userByIdResource = restApi.usersResource.addResource('{id}');

    this.lambdaFunctions = setupServiceRoutes(this, 'User', props, [
      { name: 'GetUsersLambda', handler: 'getUsers', resource: restApi.usersResource, httpMethod: 'GET', lambdaRelPath: 'users/index.ts' },
      { name: 'CreateUserLambda', handler: 'createUser', resource: restApi.usersResource, httpMethod: 'POST', lambdaRelPath: 'users/index.ts' },
      { name: 'GetUserByIdLambda', handler: 'getUserById', resource: userByIdResource, httpMethod: 'GET', lambdaRelPath: 'users/index.ts' },
      { name: 'UpdateUserLambda', handler: 'updateUser', resource: userByIdResource, httpMethod: 'PUT', lambdaRelPath: 'users/index.ts' },
      { name: 'DeleteUserLambda', handler: 'deleteUser', resource: userByIdResource, httpMethod: 'DELETE', lambdaRelPath: 'users/index.ts' },
    ]);
  }
}
