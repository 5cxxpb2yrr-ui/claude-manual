import test from "node:test";
import assert from "node:assert/strict";
import {productCandidates,safeProductImage} from "./barcode-product-lookup.mjs";
import {primaryProductImage,parseAmazonListingHtml} from "./amazon-listing-lookup.mjs";
import {readFileSync} from "node:fs";
const photo="https://m.media-amazon.com/images/I/fixture.jpg",large="https://m.media-amazon.com/images/I/fixture-large.jpg";
test("Barcode result preserves supplied photo and labeled package fields only for matching GTIN",()=>{
 const code="096619160617";
 const result=productCandidates({items:[{upc:code,title:"Fixture lubricant",images:["http://example.test/wrong.jpg",photo],size:"5 qt",brand:"Fixture",color:"Black"},{upc:"036000291452",title:"Other product",images:[large]}]},code);
 assert.equal(result.length,1);assert.equal(result[0].imageUrl,photo);assert.equal(result[0].size,"5 qt");assert.equal(result[0].color,"Black");
 for(const value of ["javascript:alert(1)","https://localhost/private.png","https://m.media-amazon.com.example.test/images/I/f.jpg","https://m.media-amazon.com/images/I/f.svg","https://user@m.media-amazon.com/images/I/f.jpg"])assert.equal(safeProductImage(value),"");
});
test("Amazon photo comes only from the primary image and prefers full resolution",()=>{
 const html='<img id="recommendation" src="'+photo+'"><img id="landingImage" src="'+photo+'" data-old-hires="'+large+'">';
 assert.equal(primaryProductImage(html),large);
 assert.equal(primaryProductImage('<img id="recommendation" src="'+photo+'">'),"");
 assert.equal(primaryProductImage('<img id="landingImage" src="https://example.test/f.jpg">'),"");
 const asin="B0DBHCFXCF";
 const page='<span id="productTitle">Fixture</span><input id="ASIN" value="'+asin+'"><table id="productDetails"><tr><th>Manufacturer Part Number</th><td>FIX-1</td></tr></table>'+html;
 assert.equal(parseAmazonListingHtml(page,asin).imageUrl,large);
});
test("All three lookup surfaces use the same photo-first result markup",()=>{
 const html=readFileSync(new URL("./public/garage.html",import.meta.url),"utf8");
 assert.equal((html.match(/data-product-result x-data=/g)||[]).length,3);
 assert.equal((html.match(/aria-label="Open full-size product photograph"/g)||[]).length,3);
 assert.match(html,/grid-template-columns:minmax\(0,2fr\) minmax\(0,3fr\)/);
 assert.equal((html.match(/referrerpolicy="no-referrer" loading="lazy"/g)||[]).length,3);
});
