# Konai for Windows x64

This package includes the same portable Markdown editor as the
[Konai Windows release](https://github.com/hanasakis/Konai/releases).
No build or download script runs on installation.

On Windows x64, using an npm account authenticated with GitHub Packages:

```powershell
npm config set "@hanasakis:registry" "https://npm.pkg.github.com"
npm install --global @hanasakis/konai
konai
konai "D:\Notes\example.md"
```

You can also download the portable executable directly from Releases without npm.
