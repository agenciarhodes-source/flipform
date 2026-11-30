import test from 'node:test';
import assert from 'node:assert/strict';
import {isSettingsScope,validScopedInput,scopedSettingsPayload,scopedWriteData} from '../lib/integration-settings-scope';
test('Meta cannot overwrite Google, WhatsApp or an omitted token',()=>{
 const settings={metaPixelEnabled:true,metaPixelId:'12345',metaAccessToken:'',googleAdsEnabled:true,ga4ApiSecret:'secret',whatsappFunnelEnabled:true};
 const input=scopedSettingsPayload('meta',settings);
 assert.deepEqual(input,{metaPixelEnabled:true,metaPixelId:'12345'});
 assert.deepEqual(scopedWriteData('meta',input,{metaPixelEnabled:true,metaPixelId:'12345',metaAccessTokenEncrypted:null,googleAdsEnabled:false,ga4ApiSecretEncrypted:null,whatsappFunnelEnabled:false}),input);
});
test('Google writes only submitted fields, never Meta or omitted secrets',()=>{
 assert.deepEqual(scopedWriteData('google',{googleAdsEnabled:false},{googleAdsEnabled:false,gtmEnabled:false,ga4ApiSecretEncrypted:null,metaPixelId:null}),{googleAdsEnabled:false});
 assert.deepEqual(scopedWriteData('google',{ga4ApiSecret:'new'},{ga4ApiSecretEncrypted:'sealed',metaAccessTokenEncrypted:null}),{ga4ApiSecretEncrypted:'sealed'});
});
test('scope input rejects cross-provider fields, blank secret and unknown scopes',()=>{
 assert.equal(isSettingsScope('whatsapp'),false);
 assert.equal(validScopedInput('meta',{googleAdsEnabled:true}),false);
 assert.equal(validScopedInput('google',{ga4ApiSecret:' '}),false);
 assert.equal(validScopedInput('meta',{metaPixelEnabled:false}),true);
 assert.equal(validScopedInput('meta',[]),false);
});
