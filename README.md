# Splitty

`index.html` is the landing page and `app.html` is the app. Open with VS Code Live Server.

## Turn on sign-up
1. In a Supabase project, open SQL Editor and run `supabase.sql`.
2. Put the project URL and publishable key in `config.js`.
3. In Authentication > URL Configuration, set the Site URL to your app's address (e.g. `http://127.0.0.1:5500/app.html`) so email links return to it.

Sync keeps one copy per account; if two devices edit at once, the last save wins. Changing currency changes the symbol only; amounts are not converted.
