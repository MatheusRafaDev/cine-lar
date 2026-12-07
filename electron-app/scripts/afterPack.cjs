const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  const srcNodeModules = path.resolve(__dirname, '..', '..', 'torrent-service', 'node_modules');
  const destNodeModules = path.join(context.appOutDir, 'resources', 'torrent-service', 'node_modules');

  if (!fs.existsSync(srcNodeModules)) {
    throw new Error(`torrent-service/node_modules nao encontrado em: ${srcNodeModules}`);
  }

  console.log(`  • copying torrent-service/node_modules -> ${destNodeModules}`);
  fs.cpSync(srcNodeModules, destNodeModules, {
    recursive: true,
    force: true,
    filter: (src) => {
      const normalized = src.replace(/\\/g, '/');
      if (
        normalized.includes('/prebuilds/darwin-') ||
        normalized.includes('/prebuilds/linux-') ||
        normalized.includes('/prebuilds/android-')
      ) {
        return false;
      }
      return true;
    }
  });
};
