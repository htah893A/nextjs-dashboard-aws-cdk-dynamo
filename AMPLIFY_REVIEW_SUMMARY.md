# Amplify Stack Review - Issues Found and Fixed

**Date**: 2026-03-31

## Issues Found and Fixed

### 1. ✅ Environment Variable Inconsistency - AWS_REGION

**Status**: FIXED

**Problem**: 
- `AmplifyHostingStack.ts` was setting `APP_AWS_REGION` instead of the standard `AWS_REGION`
- Documentation referenced `AWS_REGION`
- Created confusion and required fallback logic in `lambda-client.ts`

**Files Changed**:
1. `apps/infra/src/stacks/AmplifyHostingStack.ts` - Changed line 62 from `APP_AWS_REGION` to `AWS_REGION`
2. `apps/web/app/lib/lambda-client.ts` - Simplified LambdaClient initialization to only use `AWS_REGION`
3. `AMPLIFY_ISSUES.md` - Documented the issue and fix as Issue 8
4. `PROJECT_DOCUMENTATION.md` - Verified documentation consistency

**Impact**: 
- Better consistency with AWS conventions
- Cleaner code without unnecessary fallback logic
- Easier for developers familiar with AWS tooling

---

## Current State Assessment

### ✅ Working Correctly

1. **Monorepo Build Spec**
   - Both `amplify.yml` and CDK `buildSpec` are synchronized
   - Using `applications` format with `appRoot: apps/web`
   - `AMPLIFY_MONOREPO_APP_ROOT` environment variable set correctly

2. **Build Commands**
   - Correct working directory navigation (`cd ../..`)
   - Types package built before web app
   - Using `pnpm exec next build` to avoid symlink issues

3. **Environment Variables**
   - All required variables configured via CDK
   - Secrets properly handled:
     - `AUTH_SECRET` stored in Secrets Manager with CloudFormation dynamic reference
     - Lambda function names passed directly from ApiStack

4. **IAM Permissions**
   - Service role has `lambda:InvokeFunction` for read Lambda ARNs
   - Uses `AdministratorAccess-Amplify` managed policy

---

## Known Limitations (Acceptable Trade-offs)

### 1. COGNITO_CLIENT_SECRET Exposure

**Current Implementation**:
```typescript
{
  name: 'COGNITO_CLIENT_SECRET',
  value: props.oauthClient.userPoolClientSecret.unsafeUnwrap(),
}
```

**Why this is acceptable**:
- Cognito-generated secrets are not automatically stored in Secrets Manager
- Amplify environment variables are encrypted at rest
- Secret is not exposed in CloudFormation outputs, only in the internal template
- Alternative (custom resource) adds significant complexity

**When to revisit**:
- If compliance requires all secrets in Secrets Manager
- If the secret needs to be rotated programmatically

---

## Verification Checklist

Before deploying, verify:

- [ ] `amplify.yml` matches CDK `buildSpec`
- [ ] All Lambda function names are exported from `ApiStack`
- [ ] Environment variables table in `AMPLIFY_ISSUES.md` is up to date
- [ ] `AWS_REGION` is set (not `APP_AWS_REGION`)
- [ ] `next.config.ts` has `output: 'standalone'`
- [ ] Dashboard layout and pages have `export const dynamic = 'force-dynamic'`
- [ ] Cognito OAuth callback URLs include the Amplify domain

---

## Recent Changes Summary

### Files Modified
1. `apps/infra/src/stacks/AmplifyHostingStack.ts`
   - Changed `APP_AWS_REGION` to `AWS_REGION`
   
2. `apps/web/app/lib/lambda-client.ts`
   - Removed fallback logic for region

3. `AMPLIFY_ISSUES.md`
   - Added Issue 8 documentation
   - Updated environment variables table
   - Added Known Limitations section

4. `PROJECT_DOCUMENTATION.md`
   - Verified AWS_REGION references

### No Issues Found In
- Build spec configuration
- Monorepo structure
- IAM permissions
- Lambda function name exports
- Next.js configuration
- Environment variable handling (except region naming)

---

## Recommendations

### Short Term
- ✅ **DONE**: Standardize on `AWS_REGION` across all code and documentation
- Test deployment to verify Lambda client initialization works correctly

### Long Term (Optional)
- Consider creating a custom resource to store `COGNITO_CLIENT_SECRET` in Secrets Manager if required for compliance
- Add automated tests for build spec validation
- Consider using AWS Systems Manager Parameter Store for all Lambda function names to avoid manual synchronization

---

## Testing After Fixes

To verify the fixes work:

1. **Deploy the stack**:
   ```bash
   AWS_ACCOUNT_ID=<account-id> AWS_REGION=us-east-1 npx cdk deploy DashboardAmplifyStack
   ```

2. **Trigger Amplify build**:
   - Push to the connected branch
   - Monitor build logs in Amplify Console

3. **Verify Lambda invocation**:
   - Navigate to any dashboard page that fetches data
   - Check CloudWatch logs for Lambda invocations
   - Verify no "region undefined" errors

4. **Check environment variables**:
   - In Amplify Console → App settings → Environment variables
   - Verify `AWS_REGION` is set (not `APP_AWS_REGION`)

---

## Related Documentation

- [AMPLIFY_ISSUES.md](./AMPLIFY_ISSUES.md) - Comprehensive list of all Amplify deployment issues and fixes
- [AMPLIFY_DEPLOYMENT.md](./AMPLIFY_DEPLOYMENT.md) - Deployment guide with prerequisites
- [PROJECT_DOCUMENTATION.md](./PROJECT_DOCUMENTATION.md) - Full project documentation including Troubleshooting section
