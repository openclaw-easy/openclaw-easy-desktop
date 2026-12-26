// Runs inside Electron before the app. A home folder of its own does not cover
// everything: these would still reach the browser, the login items and the
// screen of the person at this computer.
const { app, shell } = require('electron')
const { homedir } = require('node:os')

// Windows takes the home folder from the user account, not from the environment.
app.setPath('home', homedir())
app.setLoginItemSettings = () => {}
shell.openExternal = async () => {}
shell.openPath = async () => ''
shell.showItemInFolder = () => {}

if (process.env.OPENCLAW_E2E_HIDDEN) {
  app.dock?.hide()
  app.on('browser-window-created', (_event, window) => {
    window.setOpacity(0)
    window.setFocusable(false)
    window.show = window.showInactive
  })
}
