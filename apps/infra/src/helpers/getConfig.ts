import { IAppConfig } from './IAppTypes';

export const getConfig = (): IAppConfig => {
  const { 
    AWS_ACCOUNT_ID, 
    AWS_REGION, 
    DOMAIN, 
    API_SUBDOMAIN, 
    WEB_SUBDOMAIN,
    ALARM_EMAIL,
    MONTHLY_BUDGET_LIMIT,
    DB_NAME,
    DB_USERNAME,
  } = process.env;

  if (!AWS_ACCOUNT_ID) {
    throw new Error('AWS_ACCOUNT_ID is not specified');
  }
  if (!AWS_REGION) {
    throw new Error('AWS_REGION is not specified');
  }

  const config: IAppConfig = {
    awsAccountId: AWS_ACCOUNT_ID,
    awsRegion: AWS_REGION,
    alarmEmail: ALARM_EMAIL,
    monthlyBudgetLimit: MONTHLY_BUDGET_LIMIT ? parseInt(MONTHLY_BUDGET_LIMIT, 10) : undefined,
    dbName: DB_NAME || 'dashboarddb',
    dbUsername: DB_USERNAME || 'dbadmin',
  };

  if (DOMAIN) {
    config.domain = DOMAIN;
    config.apiSubdomain = API_SUBDOMAIN;
    config.webSubdomain = WEB_SUBDOMAIN;
  }

  return config;
};
