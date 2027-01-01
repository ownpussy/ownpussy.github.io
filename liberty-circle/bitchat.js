/* Bitchat links. Official store pages and the bitchat URL scheme from the app manifests. */
(function (root) {
  'use strict';
  const IOS = 'https://apps.apple.com/us/app/bitchat-mesh/id6748219622';
  const ANDROID = 'https://play.google.com/store/apps/details?id=com.bitchat.droid';
  const SCHEME = 'bitchat://';

  function isIOS(ua, platform, touch) {
    ua = ua || '';
    return /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && touch > 1);
  }
  function storeUrl(ua, platform, touch) {
    return isIOS(ua, platform, touch) ? IOS : ANDROID;
  }
  const api = { IOS, ANDROID, SCHEME, isIOS, storeUrl };
  root.BitchatLink = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
