/* Kleiner QR-Code-Generator (Byte-Modus, Fehlerkorrektur M, Version 1–10), ohne Bibliothek. */
(function(){
'use strict';
var ECC_M=[-1,10,16,26,18,24,16,18,22,22,26],BLK_M=[-1,1,1,1,2,2,4,4,4,5,5];
function gmul(x,y){var z=0;for(var i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11D);z^=((y>>>i)&1)*x}return z&255}
function rsDiv(d){var r=[],i,j;for(i=0;i<d;i++)r.push(0);r[d-1]=1;var root=1;for(i=0;i<d;i++){for(j=0;j<r.length;j++){r[j]=gmul(r[j],root);if(j+1<r.length)r[j]^=r[j+1]}root=gmul(root,2)}return r}
function rsRem(data,div){var r=div.map(function(){return 0});data.forEach(function(b){var f=b^r.shift();r.push(0);div.forEach(function(c,i){r[i]^=gmul(c,f)})});return r}
function rawMods(v){var r=(16*v+128)*v+64;if(v>=2){var n=Math.floor(v/7)+2;r-=(25*n-10)*n-55;if(v>=7)r-=36}return r}
function dataCw(v){return Math.floor(rawMods(v)/8)-ECC_M[v]*BLK_M[v]}
function alignPos(v,size){if(v===1)return [];var n=Math.floor(v/7)+2,step=Math.ceil((v*4+4)/(n*2-2))*2,res=[6];for(var p=size-7;res.length<n;p-=step)res.splice(1,0,p);return res}
function utf8(s){var out=[];var e=unescape(encodeURIComponent(s));for(var i=0;i<e.length;i++)out.push(e.charCodeAt(i));return out}
function encode(text){
 var bytes=utf8(text),v,bits=[];
 for(v=1;v<=10;v++){var cc=v<=9?8:16;if(4+cc+bytes.length*8<=dataCw(v)*8)break}
 if(v>10)throw new Error('Text zu lang für QR');
 function put(val,n){for(var i=n-1;i>=0;i--)bits.push((val>>>i)&1)}
 put(4,4);put(bytes.length,v<=9?8:16);bytes.forEach(function(b){put(b,8)});
 var cap=dataCw(v)*8;put(0,Math.min(4,cap-bits.length));while(bits.length%8)bits.push(0);
 var data=[];for(var i=0;i<bits.length;i+=8){var b=0;for(var j=0;j<8;j++)b=(b<<1)|bits[i+j];data.push(b)}
 for(var pad=0xEC;data.length<dataCw(v);pad^=0xEC^0x11)data.push(pad);
 // Fehlerkorrektur + Verschachtelung
 var nb=BLK_M[v],el=ECC_M[v],raw=Math.floor(rawMods(v)/8),nShort=nb-raw%nb,sLen=Math.floor(raw/nb),div=rsDiv(el),blocks=[],k=0;
 for(i=0;i<nb;i++){var dat=data.slice(k,k+sLen-el+(i<nShort?0:1));k+=dat.length;var ecc=rsRem(dat,div);if(i<nShort)dat.push(0);blocks.push(dat.concat(ecc))}
 var cw=[];for(i=0;i<blocks[0].length;i++)for(j=0;j<blocks.length;j++)if(i!==sLen-el||j>=nShort)cw.push(blocks[j][i]);
 // Matrix
 var size=v*4+17,M=[],F=[];for(i=0;i<size;i++){M.push(new Array(size).fill(false));F.push(new Array(size).fill(false))}
 function setF(x,y,d){M[y][x]=d;F[y][x]=true}
 for(i=0;i<size;i++){setF(6,i,i%2===0);setF(i,6,i%2===0)}
 function finder(cx,cy){for(var dy=-4;dy<=4;dy++)for(var dx=-4;dx<=4;dx++){var d=Math.max(Math.abs(dx),Math.abs(dy)),x=cx+dx,y=cy+dy;if(x>=0&&x<size&&y>=0&&y<size)setF(x,y,d!==2&&d!==4)}}
 finder(3,3);finder(size-4,3);finder(3,size-4);
 var ap=alignPos(v,size);for(i=0;i<ap.length;i++)for(j=0;j<ap.length;j++){if(i===0&&j===0||i===0&&j===ap.length-1||i===ap.length-1&&j===0)continue;
  for(var dy=-2;dy<=2;dy++)for(var dx=-2;dx<=2;dx++)setF(ap[i]+dx,ap[j]+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1)}
 function fmt(mask){var d=(0<<3)|mask,r=d;for(var q=0;q<10;q++)r=(r<<1)^((r>>>9)*0x537);var b=((d<<10)|r)^0x5412;
  function g(n){return ((b>>>n)&1)!==0}
  for(var q=0;q<=5;q++)setF(8,q,g(q));setF(8,7,g(6));setF(8,8,g(7));setF(7,8,g(8));for(q=9;q<15;q++)setF(14-q,8,g(q));
  for(q=0;q<8;q++)setF(size-1-q,8,g(q));for(q=8;q<15;q++)setF(8,size-15+q,g(q));setF(8,size-8,true)}
 fmt(0);
 if(v>=7){var r=v;for(i=0;i<12;i++)r=(r<<1)^((r>>>11)*0x1F25);var vb=(v<<12)|r;for(i=0;i<18;i++){var bit=((vb>>>i)&1)!==0,a=size-11+i%3,bb=Math.floor(i/3);setF(a,bb,bit);setF(bb,a,bit)}}
 // Daten
 var bi=0;for(var right=size-1;right>=1;right-=2){if(right===6)right=5;for(var vert=0;vert<size;vert++)for(j=0;j<2;j++){var x=right-j,up=((right+1)&2)===0,y=up?size-1-vert:vert;
  if(!F[y][x]&&bi<cw.length*8){M[y][x]=((cw[bi>>>3]>>>(7-(bi&7)))&1)!==0;bi++}}}
 // Maske wählen
 var MASKS=[function(x,y){return (x+y)%2===0},function(x,y){return y%2===0},function(x,y){return x%3===0},function(x,y){return (x+y)%3===0},
  function(x,y){return (Math.floor(x/3)+Math.floor(y/2))%2===0},function(x,y){return x*y%2+x*y%3===0},function(x,y){return (x*y%2+x*y%3)%2===0},function(x,y){return ((x+y)%2+x*y%3)%2===0}];
 function apply(m){for(var y=0;y<size;y++)for(var x=0;x<size;x++)if(!F[y][x]&&MASKS[m](x,y))M[y][x]=!M[y][x]}
 function penalty(){var p=0,x,y,run,dark=0;
  for(y=0;y<size;y++){run=1;for(x=1;x<size;x++){if(M[y][x]===M[y][x-1]){run++;if(run===5)p+=3;else if(run>5)p++}else run=1}}
  for(x=0;x<size;x++){run=1;for(y=1;y<size;y++){if(M[y][x]===M[y-1][x]){run++;if(run===5)p+=3;else if(run>5)p++}else run=1}}
  for(y=0;y+1<size;y++)for(x=0;x+1<size;x++){var c=M[y][x];if(c===M[y][x+1]&&c===M[y+1][x]&&c===M[y+1][x+1])p+=3}
  for(y=0;y<size;y++)for(x=0;x<size;x++)if(M[y][x])dark++;p+=Math.floor(Math.abs(dark*20-size*size*10)/(size*size))*10;return p}
 var best=0,bp=1e9;for(var m=0;m<8;m++){apply(m);fmt(m);var pe=penalty();if(pe<bp){bp=pe;best=m}apply(m)}
 apply(best);fmt(best);
 return M}
function svg(text,opt){opt=opt||{};var M=encode(text),n=M.length,q=4,s=n+q*2,d='';
 for(var y=0;y<n;y++)for(var x=0;x<n;x++)if(M[y][x])d+='M'+(x+q)+' '+(y+q)+'h1v1h-1z';
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+s+' '+s+'" shape-rendering="crispEdges"'+(opt.cls?' class="'+opt.cls+'"':'')+'><rect width="'+s+'" height="'+s+'" fill="'+(opt.bg||'#fff')+'"/><path d="'+d+'" fill="'+(opt.fg||'#000')+'"/></svg>'}
window.QR={encode:encode,svg:svg};
})();
