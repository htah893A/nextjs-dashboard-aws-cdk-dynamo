# AWS Resources for Vercel Configuration

## 🔑 Environment Variables for Vercel Dashboard

Copy these values into your Vercel project settings (Settings → Environment Variables).

### AWS Configuration
```bash
AWS_REGION=us-east-1
```

### Authentication - Cognito
```bash
COGNITO_USER_POOL_ID=us-east-1_bosZc1tWU
COGNITO_CLIENT_ID=1vm8hlum8me00mvbgkef5pn1l7
COGNITO_CLIENT_SECRET=gf20s64s5drmbc463i8jatail9tb78s8ldfu68hcn6vu683qq1q
```

### NextAuth Configuration
```bash
# Generate a new secret with: openssl rand -base64 32
AUTH_SECRET=<GENERATE_NEW_SECRET>

# Update this after you get your Vercel deployment URL
AUTH_URL=https://your-app.vercel.app
```

### API Configuration
```bash
API_ENDPOINT=https://j5smgps6e7.execute-api.us-east-1.amazonaws.com/api/
```

### Lambda Function Names (Direct Invocation)

These are the **read-only** Lambda functions that Next.js Server Components invoke directly:

```bash
LAMBDA_GET_REVENUE=DashboardApiStack-RevenueServiceGetRevenueLambda23-DcdavsHzrr1P
LAMBDA_GET_LATEST_INVOICES=DashboardApiStack-DashboardServiceGetLatestInvoice-gHlbDt7AU5yS
LAMBDA_GET_CARD_DATA=DashboardApiStack-DashboardServiceGetCardDataLambd-A0oJzxbfL8hi
LAMBDA_GET_FILTERED_INVOICES=DashboardApiStack-DashboardServiceGetFilteredInvoi-nZkWe58KFKvY
LAMBDA_GET_INVOICES_PAGES=DashboardApiStack-DashboardServiceGetInvoicesPages-wDdrtCGZ49ob
LAMBDA_GET_FILTERED_CUSTOMERS=DashboardApiStack-DashboardServiceGetFilteredCusto-oIyiMCNrVMOq
LAMBDA_GET_CUSTOMERS=DashboardApiStack-CustomerServiceGetCustomersLambd-akwLZBkcxsT6
LAMBDA_GET_INVOICE_BY_ID=DashboardApiStack-InvoiceServiceGetInvoiceByIdLamb-krQOW9WsBErT
```

---

## 📋 Quick Copy-Paste Format for Vercel

For Vercel's bulk environment variable input:

```
AWS_REGION=us-east-1
COGNITO_USER_POOL_ID=us-east-1_bosZc1tWU
COGNITO_CLIENT_ID=1vm8hlum8me00mvbgkef5pn1l7
COGNITO_CLIENT_SECRET=gf20s64s5drmbc463i8jatail9tb78s8ldfu68hcn6vu683qq1q
AUTH_SECRET=<GENERATE_WITH_openssl_rand_-base64_32>
AUTH_URL=https://your-app.vercel.app
API_ENDPOINT=https://j5smgps6e7.execute-api.us-east-1.amazonaws.com/api/
LAMBDA_GET_REVENUE=DashboardApiStack-RevenueServiceGetRevenueLambda23-DcdavsHzrr1P
LAMBDA_GET_LATEST_INVOICES=DashboardApiStack-DashboardServiceGetLatestInvoice-gHlbDt7AU5yS
LAMBDA_GET_CARD_DATA=DashboardApiStack-DashboardServiceGetCardDataLambd-A0oJzxbfL8hi
LAMBDA_GET_FILTERED_INVOICES=DashboardApiStack-DashboardServiceGetFilteredInvoi-nZkWe58KFKvY
LAMBDA_GET_INVOICES_PAGES=DashboardApiStack-DashboardServiceGetInvoicesPages-wDdrtCGZ49ob
LAMBDA_GET_FILTERED_CUSTOMERS=DashboardApiStack-DashboardServiceGetFilteredCusto-oIyiMCNrVMOq
LAMBDA_GET_CUSTOMERS=DashboardApiStack-CustomerServiceGetCustomersLambd-akwLZBkcxsT6
LAMBDA_GET_INVOICE_BY_ID=DashboardApiStack-InvoiceServiceGetInvoiceByIdLamb-krQOW9WsBErT
```

---

## 🔐 Generate AUTH_SECRET

Run this command locally to generate a secure secret:

```bash
openssl rand -base64 32
```

Example output (use your own):
```
zi36rOvkYHE8N6ISUBNVyUygNS4DdVzIGVe5lIkLH8DPHiJt
```

---

## 🔗 Update Cognito Callback URLs

After you get your Vercel deployment URL, update Cognito:

```bash
# Replace YOUR_VERCEL_URL with your actual Vercel URL (e.g., https://nextjs-dashboard-aws-cdk.vercel.app)
aws cognito-idp update-user-pool-client \
  --user-pool-id us-east-1_bosZc1tWU \
  --client-id 1vm8hlum8me00mvbgkef5pn1l7 \
  --callback-urls \
    "http://localhost:3000/api/auth/callback/cognito" \
    "https://YOUR_VERCEL_URL/api/auth/callback/cognito" \
  --logout-urls \
    "http://localhost:3000" \
    "https://YOUR_VERCEL_URL" \
  --allowed-o-auth-flows "code" \
  --allowed-o-auth-scopes "openid" "email" "profile" \
  --allowed-o-auth-flows-user-pool-client
```

**Important:** Vercel gives you a URL like `https://your-project-name.vercel.app` after first deployment. Use that exact URL in the command above.

---

## 🌐 Cognito Hosted UI URL (for reference)

If you want to test the OAuth flow directly:

```
https://dashboard-app-541527326636.auth.us-east-1.amazoncognito.com/oauth2/authorize?client_id=1vm8hlum8me00mvbgkef5pn1l7&response_type=code&scope=openid+email+profile&redirect_uri=https://YOUR_VERCEL_URL/api/auth/callback/cognito
```

---

## 📊 All Lambda Functions (Complete List)

For reference, here are ALL Lambda functions in your stack:

### Read Functions (used by Server Components)
- ✅ `DashboardApiStack-RevenueServiceGetRevenueLambda23-DcdavsHzrr1P`
- ✅ `DashboardApiStack-DashboardServiceGetLatestInvoice-gHlbDt7AU5yS`
- ✅ `DashboardApiStack-DashboardServiceGetCardDataLambd-A0oJzxbfL8hi`
- ✅ `DashboardApiStack-DashboardServiceGetFilteredInvoi-nZkWe58KFKvY`
- ✅ `DashboardApiStack-DashboardServiceGetInvoicesPages-wDdrtCGZ49ob`
- ✅ `DashboardApiStack-DashboardServiceGetFilteredCusto-oIyiMCNrVMOq`
- ✅ `DashboardApiStack-CustomerServiceGetCustomersLambd-akwLZBkcxsT6`
- ✅ `DashboardApiStack-InvoiceServiceGetInvoiceByIdLamb-krQOW9WsBErT`

### Write Functions (used via API Gateway from Server Actions)
- `DashboardApiStack-InvoiceServiceCreateInvoiceLambd-d6vjKbFy59DN`
- `DashboardApiStack-InvoiceServiceUpdateInvoiceLambd-aweC0JCD0ZJ4`
- `DashboardApiStack-InvoiceServiceDeleteInvoiceLambd-AlBE9rN8gX0P`
- `DashboardApiStack-CustomerServiceCreateCustomerLam-OZh6nMxmYWz7`
- `DashboardApiStack-CustomerServiceUpdateCustomerLam-qLw75MoX3BJQ`
- `DashboardApiStack-CustomerServiceDeleteCustomerLam-tLNEMqxt5QUv`
- `DashboardApiStack-RevenueServiceUpsertRevenueLambd-29qA3QwHzbqf`
- `DashboardApiStack-RevenueServiceDeleteRevenueLambd-41D8kEP0uczR`

### Utility Functions
- `DashboardApiStack-SeedServiceSeedLambda8E4FF637-c4yvxCkblS0R` (database seeding)
- `DashboardApiStack-RevenueServiceGetRevenueByMonthL-GiWJTH2eaj4b` (analytics)

---

## 🚀 Quick Deployment Checklist

1. **Deploy to Vercel**
   ```bash
   vercel
   ```

2. **Add Environment Variables** (copy from Quick Copy-Paste section above)
   - Generate new `AUTH_SECRET`
   - Update `AUTH_URL` with your Vercel URL

3. **Update Cognito Callbacks** (run command above with your Vercel URL)

4. **Test Application**
   - Visit your Vercel URL
   - Click "Sign in with Cognito"
   - Verify dashboard loads

---

## 🔍 Verification Commands

After deployment, test that everything works:

```bash
# Test API Gateway
curl https://j5smgps6e7.execute-api.us-east-1.amazonaws.com/api/health

# Check Cognito domain
echo "https://dashboard-app-541527326636.auth.us-east-1.amazoncognito.com"

# Verify Lambda can be invoked (requires AWS credentials)
aws lambda invoke --function-name DashboardApiStack-RevenueServiceGetRevenueLambda23-DcdavsHzrr1P --payload '{}' response.json
```

---

**Generated:** 2026-03-31
**AWS Account:** 541527326636
**Region:** us-east-1
