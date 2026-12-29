# Tornado town server

Serves the Tornado town page and passes encrypted messages between the players of a room (up to 8).
It cannot read the messages and saves nothing. Storm files (`.nc`) never go through it.

## Put it on Render

1. Make a new GitHub repository and upload everything in this folder, with `public/index.html` inside the `public` folder.
2. On render.com choose **New**, then **Web Service**, and pick the repository.
3. Use these settings:

| Setting | Value |
|---|---|
| Language | Node |
| Region | the one closest to you |
| Build Command | `npm install` |
| Start Command | `node server.js` |
| Instance Type | Free |

4. Press **Deploy**. The address Render shows is the game: open it, load a town, press **Play with friends**, then **Make a room**.

A free server sleeps after about 15 minutes without players. The next visit wakes it, which takes about a minute.

## Try it on your own PC

    npm install
    node server.js

Then open http://localhost:3000 in two browser windows.

## A newer version of the game

Replace `public/index.html` with the new HTML file. Render updates by itself. Everyone needs to reload the page.
