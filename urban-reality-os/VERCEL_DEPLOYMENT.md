# Vercel Deployment Guide

## What's Been Set Up

✅ **Vercel Configuration Files Created:**
- `vercel.json` — Build settings (npm run build, output dist)
- `.vercelignore` — Excludes backend, docs, env files

✅ **Git Committed:**
- Vercel config is now tracked in your git repository (commit: `dddb855`)

## Deployment Steps

### Option 1: Deploy via Vercel Web Dashboard (Recommended)

1. **Go to Vercel**: https://vercel.com
2. **Sign in or create account** (connect GitHub for easiest setup)
3. **Click "Add New" → "Project"**
4. **Select your GitHub repository** (`urbanReality`)
5. **Configure Environment Variables:**
   - `VITE_BACKEND_URL` → Your deployed backend URL (e.g., https://api.yourdomain.com)
   - `VITE_TOMTOM_API_KEY` → TomTom API key
   - `VITE_OPENWEATHER_API_KEY` → OpenWeather API key
   - `VITE_GOOGLE_CLIENT_ID` → Google OAuth client ID
   - `VITE_OPENAQ_API_KEY` → OpenAQ API key
   - `VITE_CITY_INTEL_API` → Your city intel backend URL
6. **Click "Deploy"** — Vercel auto-detects build settings from `vercel.json`

### Option 2: Push and Auto-Deploy via Git

1. **Ensure GitHub is connected:**
   ```bash
   git push origin master
   ```
2. **Vercel watches your repository** for new commits
3. **Every push to `master` triggers auto-deployment**

## Important: Backend Deployment

The frontend is now ready to deploy, but you also need to deploy the backend:

### Backend Deployment Options:

1. **Railway.app** (Recommended)
   - Great PostgreSQL + Redis support
   - Simple Node.js deployment

2. **Render.com**
   - Free tier with restrictions
   - Full Node.js + database support

3. **Heroku** (Legacy)
   - No longer free, but still available

4. **AWS/DigitalOcean/Linode**
   - More complex but scalable

### Backend Configuration:

The backend needs to:
- Run `node backend/api-server/index.js` or via `npm start`
- Listen on the port configured in environment
- Be accessible via the URL you set in `VITE_BACKEND_URL`

## Post-Deployment Checklist

- [ ] Frontend deployed and accessible on Vercel
- [ ] Backend deployed and accessible
- [ ] Set `VITE_BACKEND_URL` to point to live backend
- [ ] Test click locations → verify city intelligence data loads
- [ ] Test authentication flow with Google OAuth
- [ ] Verify API calls to external services (Nominatim, WAQI, OpenAQ, etc.)
- [ ] Set up custom domain (optional)

## Next Steps

1. **Push to GitHub** (if not already done)
2. **Connect to Vercel** via dashboard
3. **Deploy backend** to your chosen platform
4. **Set environment variables** in Vercel project settings
5. **Run production tests** against the live deployment

Need help with backend deployment? Let me know which platform you'd prefer!
