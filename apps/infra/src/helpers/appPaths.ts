import * as path from 'path';

export const projectRootPath = path.resolve(__dirname, '../../../..');
export const lambdasDirPath = path.join(projectRootPath, 'packages/lambdas');
export const webDistPath = path.join(projectRootPath, 'apps/web/dist');
