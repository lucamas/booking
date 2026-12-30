// Le regole di prenotazione (public/rules.js) sono le stesse del sito: Metro deve poterle leggere fuori da questa cartella.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...config.watchFolders, path.resolve(__dirname, '../public')];
module.exports = config;
