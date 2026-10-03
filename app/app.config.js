// app.json holds the config; this only adds Firebase's google-services.json (needed for push on
// Android). It isn't in git: EAS builds get it from the GOOGLE_SERVICES_JSON file variable,
// local builds can drop the file next to this one.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const file = process.env.GOOGLE_SERVICES_JSON ?? (fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : undefined);
  return file ? { ...config, android: { ...config.android, googleServicesFile: file } } : config;
};
