const fs = require('node:fs');
const path = require('node:path');

/**
 * Keep only en-US locale pack in packaged Electron output to reduce installer size.
 * @param {import('app-builder-lib').AfterPackContext} context
 */
module.exports = async function afterPack(context) {
  const localesDir = path.join(context.appOutDir, 'locales');
  if (!fs.existsSync(localesDir)) return;

  for (const file of fs.readdirSync(localesDir)) {
    if (file !== 'en-US.pak') {
      fs.rmSync(path.join(localesDir, file), { force: true });
    }
  }
};
