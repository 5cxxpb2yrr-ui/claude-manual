import test from "node:test";
import assert from "node:assert/strict";
import {parseAmazonListingHtml} from "./amazon-listing-lookup.mjs";
const asin="B0DBHCFXCF";
const page=body=>'<span id="productTitle">Synthetic fixture product</span><input id="ASIN" value="'+asin+'">'+body;
const row=(k,v)=>'<tr><th>'+k+'</th><td>'+v+'</td></tr>';
const structured=data=>'<script type="application/ld+json">'+JSON.stringify(data)+'</script>';
test("Scoped product details support unlabeled tables and explicit part number aliases",()=>{
 const result=parseAmazonListingHtml(page('<div id="productOverview_feature_div"><div><table>'+row("Brand","Fixture Brand")+row("Part Number","FIX-123")+'</table></div></div>'),asin);
 assert.match(result.specText,/Manufacturer Part Number: FIX-123/);
 assert.match(result.specText,/Brand: Fixture Brand/);
});
test("Scoped definition lists support model numbers",()=>{
 const result=parseAmazonListingHtml(page('<section id="productInformation"><dl><dt>Model Number</dt><dd>MODEL-42</dd></dl></section>'),asin);
 assert.match(result.specText,/Item model number: MODEL-42/);
});
test("Structured metadata supplements matching ASIN only",()=>{
 const result=parseAmazonListingHtml(page(structured({"@graph":[{"@type":"Product","sku":asin,"mpn":"FIX-123","brand":{"name":"Fixture Brand"}},{"@type":"Product","sku":"B000OTHER1","mpn":"FOREIGN"}]})),asin);
 assert.match(result.specText,/Manufacturer Part Number: FIX-123/);
 assert.doesNotMatch(result.specText,/FOREIGN/);
});
test("Unrelated recommendation table, foreign structured product and ASIN-only SKU are insufficient",()=>{
 const html=page('<div id="recommendations"><table>'+row("Part Number","FOREIGN")+'</table></div>'+structured([{"@type":"Product","sku":"B000OTHER1","mpn":"FOREIGN"},{"@type":"Product","sku":asin}]));
 assert.throws(()=>parseAmazonListingHtml(html,asin),/did not expose/);
});
test("Never substitute ASIN for part or model number",()=>{
 const html=page('<div id="productOverview_feature_div"><table>'+row("Part Number",asin)+row("Model Number",asin)+'</table></div>'+structured({"@type":"Product","sku":asin,"mpn":asin}));
 assert.throws(()=>parseAmazonListingHtml(html,asin),/did not expose/);
});
test("Conflicting explicit numbers fail safely",()=>{
 const html=page('<div id="productOverview_feature_div"><table>'+row("Part Number","FIX-123")+'</table></div>'+structured({"@type":"Product","sku":asin,"mpn":"FIX-999"}));
 assert.throws(()=>parseAmazonListingHtml(html,asin),/conflicting product identity/);
});
