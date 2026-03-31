# Common Vercel Build Errors & Fixes

## 🔧 Quick Fix Guide

### Error 1: "Cannot find module '@dashboard-app/types'"

**Symptom:**
```
Error: Cannot find module '@dashboard-app/types'
```

**Cause:** Types package not built before web package

**Fix:** Update `vercel.json` build command:
```json
{
  "buildCommand": "cd ../.. && pnpm install && pnpm --filter @dashboard-app/types build && pnpm --filter @dashboard-app/web build"
}
```

Already configured in your `vercel.json` ✅

---

### Error 2: "Module not found: Can't resolve 'next-auth/jwt'"

**Symptom:**
```
Module not found: Can't resolve 'next-auth/jwt'
```

**Cause:** Missing import in auth.ts

**Fix:** Ensure auth.ts has:
```typescript
import type { JWT } from 'next-auth/jwt';
```

Already fixed in your `auth.ts` ✅

---

### Error 3: Environment Variables Not Found

**Symptom:**
```
Error: AWS_REGION is not defined
```

**Cause:** Environment variables not configured in Vercel

**Fix:** Import `.env.vercel` file to Vercel Dashboard
- Go to Settings → Environment Variables
- Click "Import"
- Upload `.env.vercel`

📄 File ready: `.env.vercel` ✅

---

### Error 4: "Build Command Exited with 1"

**Symptom:**
```
Error: Command "pnpm build" exited with 1
```

**Possible Causes:**
1. Missing TypeScript types
2. Lint errors
3. Missing environment variables during build

**Fix:** Check build logs in Vercel Dashboard for specific error

---

### Error 5: Runtime Error - "Invalid redirect_uri"

**Symptom:**
- Build succeeds but login fails
- Cognito error: "Invalid redirect_uri"

**Fix:** Update Cognito callback URLs after deployment:
```bash
aws cognito-idp update-user-pool-client \
  --user-pool-id us-east-1_bosZc1tWU \
  --client-id 1vm8hlum8me00mvbgkef5pn1l7 \
  --callback-urls \
    "http://localhost:3000/api/auth/callback/cognito" \
    "https://your-app.vercel.app/api/auth/callback/cognito" \
  --logout-urls \
    "http://localhost:3000" \
    "https://your-app.vercel.app"
```

---

### Error 6: CORS Issues

**Symptom:**
```
Access to fetch at 'API_ENDPOINT' from origin 'vercel.app' has been blocked by CORS
```

**Fix:** Redeploy API stack with updated CORS:
```bash
cd apps/infra
npx cdk deploy DashboardApiStack
```

Already configured: `corsOrigins: ['*.vercel.app']` ✅

---

## 🚀 Recommended Deployment Steps

### 1. Push to GitHub
```bash
git push origin main
```

### 2. Deploy via Vercel Dashboard (Easiest)

1. Go to [vercel.com/new](https://vercel.com/new)
2. Import your GitHub repository: `htah893A/nextjs-dashboard-cdk`
3. **Configure Build Settings:**
   - Framework Preset: **Next.js**
   - Root Directory: **`./`** (leave as repo root)
   - Build Command: **Custom**
     ```bash
     cd ../.. && pnpm install && pnpm --filter @dashboard-app/types build && pnpm --filter @dashboard-app/web build
     ```
   - Output Directory: **`apps/web/.next`**
   - Install Command: **`pnpm install`**

4. **Import Environment Variables:**
   - Click "Environment Variables" section
   - Import `.env.vercel` file
   - **OR** copy-paste from `AWS_RESOURCES_FOR_VERCEL.md`

5. Click **Deploy**

### 3. After First Deploy

Update `AUTH_URL` in Vercel with your actual URL:
```bash
# In Vercel Dashboard → Settings → Environment Variables
# Update AUTH_URL to: https://your-actual-url.vercel.app
```

Update Cognito (see Error 5 fix above)

---

## 🐛 If Build Still Fails

### Get Detailed Build Logs

1. Go to Vercel Dashboard → Your Project → Deployments
2. Click on the failed deployment
3. View the build log
4. Look for the exact error message

### Common Issues in Vercel Build Logs

**"pnpm: command not found"**
- Fix: Ensure pnpm is specified in `package.json` packageManager field ✅ Already set

**"Turborepo cache issues"**
- Fix: Turborepo works natively with Vercel ✅ Should work

**"Module resolution errors"**
- Fix: Check that all imports use workspace protocol correctly
- Verify `packages/types/package.json` exports are correct ✅ Already verified

---

## 📋 Pre-Deployment Checklist

- [x] AWS stacks deployed
- [x] Amplify removed
- [x] Vercel config created
- [x] Environment variables prepared
- [x] TypeScript checks pass
- [x] All changes committed
- [ ] Changes pushed to GitHub ← **YOU ARE HERE**
- [ ] Deployed to Vercel
- [ ] Environment variables imported
- [ ] AUTH_URL updated
- [ ] Cognito callbacks updated

---

## 🆘 Need Help?

Share the specific error message from Vercel build logs and I can help diagnose!
