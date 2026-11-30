// Shared allowlists. A provider page may only update fields that belong to it.
export const SETTINGS_SCOPES={
  meta:['metaPixelEnabled','metaPixelId','metaTestEventCode','metaAccessToken'],
  google:['gtmEnabled','gtmContainerId','ga4Enabled','ga4MeasurementId','ga4ApiSecret','googleAdsEnabled','googleAdsId','googleAdsLabel'],
} as const;
export type SettingsScope=keyof typeof SETTINGS_SCOPES;
const secretFields=['metaAccessToken','ga4ApiSecret'];
export function isSettingsScope(value:unknown):value is SettingsScope{return value==='meta'||value==='google';}
export function scopedSettingsPayload(scope:SettingsScope,settings:Record<string,unknown>){
  return Object.fromEntries(SETTINGS_SCOPES[scope].filter(key=>settings[key]!==undefined&&(!secretFields.includes(key)||typeof settings[key]==='string'&&String(settings[key]).trim()!=='')).map(key=>[key,settings[key]]));
}
export function validScopedInput(scope:SettingsScope,value:unknown):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length>0&&Object.keys(value).every(key=>(SETTINGS_SCOPES[scope] as readonly string[]).includes(key))&&Object.entries(value).every(([key,v])=>!secretFields.includes(key)||typeof v==='string'&&v.trim()!=='');
}
export function scopedWriteData(scope:SettingsScope,input:Record<string,unknown>,data:Record<string,unknown>){
  const keys=SETTINGS_SCOPES[scope].filter(key=>Object.prototype.hasOwnProperty.call(input,key)).map(key=>secretFields.includes(key)?key+'Encrypted':key);
  return Object.fromEntries(keys.filter(key=>Object.prototype.hasOwnProperty.call(data,key)).map(key=>[key,data[key]]));
}
