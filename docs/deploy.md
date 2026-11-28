# GitHub Pages Deployment Guide

> For a new public repository, use the clean source snapshot. The upstream Git history contains a tracked environment file. Revoke any real credential that was exposed in that history.

This guide explains how to deploy this application to GitHub Pages using GitHub Actions.

## Live Site

The upstream demo is hosted separately. Your own Pages URL is shown under **Settings → Pages** in your repository.

## Prerequisites

- A GitHub repository for this project
- GitHub Actions enabled in your repository (enabled by default)

## Setup Steps

### 1. Configure Base Path

The workflow uses `GITHUB_REPOSITORY` to build for your repository path. Repositories named `<owner>.github.io` use the root path. Local development defaults to `/tattoo-editor-demo/`.

### 2. Enable GitHub Pages

1. Go to your repository on GitHub
2. Navigate to **Settings** → **Pages**
3. Under **Source**, select **"GitHub Actions"** (not "Deploy from a branch")
4. Save the settings

### 3. Push to Trigger Deployment

Once you've enabled GitHub Pages:

1. Commit the clean source in your own repository and push to its `main` or `master` branch.
   ```bash
   git add .
   git commit -m "Add GitHub Pages deployment"
   git push origin main
   ```

2. The GitHub Actions workflow will automatically:
   - Build your application
   - Deploy it to GitHub Pages

3. Monitor the deployment:
   - Go to the **Actions** tab in your GitHub repository
   - You should see a workflow run called "Deploy to GitHub Pages"
   - Wait for it to complete (usually takes 1-2 minutes)

### 4. Access Your Deployed Site

After the first successful deployment, your site will be available at:

```
https://[username].github.io/[repository-name]/
```

For example, if your username is `johndoe` and repository is `editor`:
```
https://johndoe.github.io/editor/
```

## Manual Deployment

You can also trigger a manual deployment:

1. Go to the **Actions** tab in your GitHub repository
2. Select the "Deploy to GitHub Pages" workflow
3. Click **"Run workflow"**
4. Select the branch (usually `master` or `main`)
5. Click **"Run workflow"**

## Troubleshooting

### Build Fails

- Check the **Actions** tab for error messages
- Ensure all dependencies are listed in `package.json`
- Verify that `npm run build` works locally

### Site Shows 404

- Verify the base path in `vite.config.ts` matches your repository name
- Check that GitHub Pages is enabled and using "GitHub Actions" as the source
- Wait a few minutes after deployment - GitHub Pages can take time to propagate

### Assets Not Loading

- Ensure the base path is correctly configured
- Check browser console for 404 errors on assets
- Verify that all assets are in the `public` directory or properly imported

### Branch Name Mismatch

If your default branch is `main` instead of `master`:

1. Open `.github/workflows/deploy.yml`
2. Change `branches: - master` to `branches: - main`

## Local Testing

To test the production build locally before deploying:

```bash
npm run build
npm run preview
```

This will build the application and serve it locally, allowing you to verify that everything works correctly with the production configuration.

## Continuous Deployment

The workflow is configured to automatically deploy on every push to the `master` branch. If you want to deploy only on specific branches or tags, modify the `on.push.branches` section in `.github/workflows/deploy.yml`.
