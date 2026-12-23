// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/keydock.user.js 与 userscript/vendor/noble/
// ==UserScript==
// @name         __KD_NAME__
// @namespace    __KD_NS__
// @version      __KD_VERSION__
// @description  在网页登录时用密钥坞密码库填写账号密码；数据端到端加密，解锁与解密只在本机进行，不自动提交
// @author       Mr lin
// __KD_META_MATCH__
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @connect      __KD_HOST__
// @downloadURL  __KD_PUBLIC_URL__/__KD_FILE__.user.js
// @updateURL    __KD_PUBLIC_URL__/__KD_FILE__.meta.js
// @run-at       document-end
// ==/UserScript==

// ==== 来源：userscript/vendor/noble/noble.bundle.js ====
/*! KDNoble bundle | @noble/hashes 1.8.0 & @noble/ciphers 1.3.0 | MIT License | https://github.com/paulmillr/noble-hashes , noble-ciphers */
var KDNoble=(()=>{var tt=Object.defineProperty;var vt=Object.getOwnPropertyDescriptor;var Ft=Object.getOwnPropertyNames;var Dt=Object.prototype.hasOwnProperty;var Vt=(t,e)=>{for(var n in e)tt(t,n,{get:e[n],enumerable:!0})},Mt=(t,e,n,o)=>{if(e&&typeof e=="object"||typeof e=="function")for(let r of Ft(e))!Dt.call(t,r)&&r!==n&&tt(t,r,{get:()=>e[r],enumerable:!(o=vt(e,r))||o.enumerable});return t};var Wt=t=>Mt(tt({},"__esModule",{value:!0}),t);var ae={};Vt(ae,{gcm:()=>Tt,hkdf:()=>mt,hmac:()=>T,pbkdf2:()=>xt,sha256:()=>yt});function Gt(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function S(t){if(!Number.isSafeInteger(t)||t<0)throw new Error("positive integer expected, got "+t)}function O(t,...e){if(!Gt(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("Uint8Array expected of length "+e+", got length="+t.length)}function K(t){if(typeof t!="function"||typeof t.create!="function")throw new Error("Hash should be wrapped by utils.createHasher");S(t.outputLen),S(t.blockLen)}function V(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)throw new Error("Hash#digest() has already been called")}function ut(t,e){O(t);let n=e.outputLen;if(t.length<n)throw new Error("digestInto() expects output buffer of length at least "+n)}function L(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function M(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}function E(t,e){return t<<32-e|t>>>e}function lt(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function C(t){return typeof t=="string"&&(t=lt(t)),O(t),t}function et(t){return typeof t=="string"&&(t=lt(t)),O(t),t}function dt(t,e){if(e!==void 0&&{}.toString.call(e)!=="[object Object]")throw new Error("options should be object or undefined");return Object.assign(t,e)}var D=class{};function pt(t){let e=o=>t().update(C(o)).digest(),n=t();return e.outputLen=n.outputLen,e.blockLen=n.blockLen,e.create=()=>t(),e}var R=class extends D{constructor(e,n){super(),this.finished=!1,this.destroyed=!1,K(e);let o=C(n);if(this.iHash=e.create(),typeof this.iHash.update!="function")throw new Error("Expected instance of class which extends utils.Hash");this.blockLen=this.iHash.blockLen,this.outputLen=this.iHash.outputLen;let r=this.blockLen,s=new Uint8Array(r);s.set(o.length>r?e.create().update(o).digest():o);for(let c=0;c<s.length;c++)s[c]^=54;this.iHash.update(s),this.oHash=e.create();for(let c=0;c<s.length;c++)s[c]^=106;this.oHash.update(s),L(s)}update(e){return V(this),this.iHash.update(e),this}digestInto(e){V(this),O(e,this.outputLen),this.finished=!0,this.iHash.digestInto(e),this.oHash.update(e),this.oHash.digestInto(e),this.destroy()}digest(){let e=new Uint8Array(this.oHash.outputLen);return this.digestInto(e),e}_cloneInto(e){e||(e=Object.create(Object.getPrototypeOf(this),{}));let{oHash:n,iHash:o,finished:r,destroyed:s,blockLen:c,outputLen:i}=this;return e=e,e.finished=r,e.destroyed=s,e.blockLen=c,e.outputLen=i,e.oHash=n._cloneInto(e.oHash),e.iHash=o._cloneInto(e.iHash),e}clone(){return this._cloneInto()}destroy(){this.destroyed=!0,this.oHash.destroy(),this.iHash.destroy()}},T=(t,e,n)=>new R(t,e).update(n).digest();T.create=(t,e)=>new R(t,e);function Pt(t,e,n,o){K(t);let r=dt({dkLen:32,asyncTick:10},o),{c:s,dkLen:c,asyncTick:i}=r;if(S(s),S(c),S(i),s<1)throw new Error("iterations (c) should be >= 1");let f=et(e),h=et(n),u=new Uint8Array(c),a=T.create(t,f),l=a._cloneInto().update(h);return{c:s,dkLen:c,asyncTick:i,DK:u,PRF:a,PRFSalt:l}}function Nt(t,e,n,o,r){return t.destroy(),e.destroy(),o&&o.destroy(),L(r),n}function xt(t,e,n,o){let{c:r,dkLen:s,DK:c,PRF:i,PRFSalt:f}=Pt(t,e,n,o),h,u=new Uint8Array(4),a=M(u),l=new Uint8Array(i.outputLen);for(let d=1,p=0;p<s;d++,p+=i.outputLen){let x=c.subarray(p,p+i.outputLen);a.setInt32(0,d,!1),(h=f._cloneInto(h)).update(u).digestInto(l),x.set(l.subarray(0,x.length));for(let w=1;w<r;w++){i._cloneInto(h).update(l).digestInto(l);for(let g=0;g<x.length;g++)x[g]^=l[g]}}return Nt(i,f,c,h,l)}function zt(t,e,n,o){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,n,o);let r=BigInt(32),s=BigInt(4294967295),c=Number(n>>r&s),i=Number(n&s),f=o?4:0,h=o?0:4;t.setUint32(e+f,c,o),t.setUint32(e+h,i,o)}function bt(t,e,n){return t&e^~t&n}function gt(t,e,n){return t&e^t&n^e&n}var Z=class extends D{constructor(e,n,o,r){super(),this.finished=!1,this.length=0,this.pos=0,this.destroyed=!1,this.blockLen=e,this.outputLen=n,this.padOffset=o,this.isLE=r,this.buffer=new Uint8Array(e),this.view=M(this.buffer)}update(e){V(this),e=C(e),O(e);let{view:n,buffer:o,blockLen:r}=this,s=e.length;for(let c=0;c<s;){let i=Math.min(r-this.pos,s-c);if(i===r){let f=M(e);for(;r<=s-c;c+=r)this.process(f,c);continue}o.set(e.subarray(c,c+i),this.pos),this.pos+=i,c+=i,this.pos===r&&(this.process(n,0),this.pos=0)}return this.length+=e.length,this.roundClean(),this}digestInto(e){V(this),ut(e,this),this.finished=!0;let{buffer:n,view:o,blockLen:r,isLE:s}=this,{pos:c}=this;n[c++]=128,L(this.buffer.subarray(c)),this.padOffset>r-c&&(this.process(o,0),c=0);for(let a=c;a<r;a++)n[a]=0;zt(o,r-8,BigInt(this.length*8),s),this.process(o,0);let i=M(e),f=this.outputLen;if(f%4)throw new Error("_sha2: outputLen should be aligned to 32bit");let h=f/4,u=this.get();if(h>u.length)throw new Error("_sha2: outputLen bigger than state");for(let a=0;a<h;a++)i.setUint32(4*a,u[a],s)}digest(){let{buffer:e,outputLen:n}=this;this.digestInto(e);let o=e.slice(0,n);return this.destroy(),o}_cloneInto(e){e||(e=new this.constructor),e.set(...this.get());let{blockLen:n,buffer:o,length:r,finished:s,destroyed:c,pos:i}=this;return e.destroyed=c,e.finished=s,e.length=r,e.pos=i,r%n&&e.buffer.set(o),e}clone(){return this._cloneInto()}},_=Uint32Array.from([1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,528734635,1541459225]);var jt=Uint32Array.from([1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298]),k=new Uint32Array(64),nt=class extends Z{constructor(e=32){super(64,e,8,!1),this.A=_[0]|0,this.B=_[1]|0,this.C=_[2]|0,this.D=_[3]|0,this.E=_[4]|0,this.F=_[5]|0,this.G=_[6]|0,this.H=_[7]|0}get(){let{A:e,B:n,C:o,D:r,E:s,F:c,G:i,H:f}=this;return[e,n,o,r,s,c,i,f]}set(e,n,o,r,s,c,i,f){this.A=e|0,this.B=n|0,this.C=o|0,this.D=r|0,this.E=s|0,this.F=c|0,this.G=i|0,this.H=f|0}process(e,n){for(let a=0;a<16;a++,n+=4)k[a]=e.getUint32(n,!1);for(let a=16;a<64;a++){let l=k[a-15],d=k[a-2],p=E(l,7)^E(l,18)^l>>>3,x=E(d,17)^E(d,19)^d>>>10;k[a]=x+k[a-7]+p+k[a-16]|0}let{A:o,B:r,C:s,D:c,E:i,F:f,G:h,H:u}=this;for(let a=0;a<64;a++){let l=E(i,6)^E(i,11)^E(i,25),d=u+l+bt(i,f,h)+jt[a]+k[a]|0,x=(E(o,2)^E(o,13)^E(o,22))+gt(o,r,s)|0;u=h,h=f,f=i,i=c+d|0,c=s,s=r,r=o,o=d+x|0}o=o+this.A|0,r=r+this.B|0,s=s+this.C|0,c=c+this.D|0,i=i+this.E|0,f=f+this.F|0,h=h+this.G|0,u=u+this.H|0,this.set(o,r,s,c,i,f,h,u)}roundClean(){L(k)}destroy(){this.set(0,0,0,0,0,0,0,0),L(this.buffer)}};var yt=pt(()=>new nt);function Rt(t,e,n){return K(t),n===void 0&&(n=new Uint8Array(t.outputLen)),T(t,C(n),C(e))}var ot=Uint8Array.from([0]),wt=Uint8Array.of();function Zt(t,e,n,o=32){K(t),S(o);let r=t.outputLen;if(o>255*r)throw new Error("Length should be <= 255*HashLen");let s=Math.ceil(o/r);n===void 0&&(n=wt);let c=new Uint8Array(s*r),i=T.create(t,e),f=i._cloneInto(),h=new Uint8Array(i.outputLen);for(let u=0;u<s;u++)ot[0]=u+1,f.update(u===0?wt:h).update(n).update(ot).digestInto(h),c.set(h,r*u),i._cloneInto(f);return i.destroy(),f.destroy(),L(h,ot),c.slice(0,o)}var mt=(t,e,n,o,r)=>Zt(t,Rt(t,e,n),o,r);function At(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function Yt(t){if(typeof t!="boolean")throw new Error(`boolean expected, not ${t}`)}function y(t,...e){if(!At(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("Uint8Array expected of length "+e+", got length="+t.length)}function N(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)throw new Error("Hash#digest() has already been called")}function rt(t,e){y(t);let n=e.outputLen;if(t.length<n)throw new Error("digestInto() expects output buffer of length at least "+n)}function Lt(t){return new Uint8Array(t.buffer,t.byteOffset,t.byteLength)}function B(t){return new Uint32Array(t.buffer,t.byteOffset,Math.floor(t.byteLength/4))}function U(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function W(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}var qt=new Uint8Array(new Uint32Array([287454020]).buffer)[0]===68;function Jt(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function G(t){if(typeof t=="string")t=Jt(t);else if(At(t))t=v(t);else throw new Error("Uint8Array expected, got "+typeof t);return t}function Et(t,e){if(t.length!==e.length)return!1;let n=0;for(let o=0;o<t.length;o++)n|=t[o]^e[o];return n===0}var Bt=(t,e)=>{function n(o,...r){if(y(o),!qt)throw new Error("Non little-endian hardware is not yet supported");if(t.nonceLength!==void 0){let u=r[0];if(!u)throw new Error("nonce / iv required");t.varSizeNonce?y(u):y(u,t.nonceLength)}let s=t.tagLength;s&&r[1]!==void 0&&y(r[1]);let c=e(o,...r),i=(u,a)=>{if(a!==void 0){if(u!==2)throw new Error("cipher output not supported");y(a)}},f=!1;return{encrypt(u,a){if(f)throw new Error("cannot encrypt() twice with same key + nonce");return f=!0,y(u),i(c.encrypt.length,a),c.encrypt(u,a)},decrypt(u,a){if(y(u),s&&u.length<s)throw new Error("invalid ciphertext length: smaller than tagLength="+s);return i(c.decrypt.length,a),c.decrypt(u,a)}}}return Object.assign(n,t),n};function Ut(t,e,n=!0){if(e===void 0)return new Uint8Array(t);if(e.length!==t)throw new Error("invalid output length, expected "+t+", got: "+e.length);if(n&&!z(e))throw new Error("invalid output, must be aligned");return e}function Y(t,e,n,o){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,n,o);let r=BigInt(32),s=BigInt(4294967295),c=Number(n>>r&s),i=Number(n&s),f=o?4:0,h=o?0:4;t.setUint32(e+f,c,o),t.setUint32(e+h,i,o)}function Ht(t,e,n){Yt(n);let o=new Uint8Array(16),r=W(o);return Y(r,0,BigInt(e),n),Y(r,8,BigInt(t),n),o}function z(t){return t.byteOffset%4===0}function v(t){return Uint8Array.from(t)}var I=16,ct=new Uint8Array(16),H=B(ct),Xt=225,$t=(t,e,n,o)=>{let r=o&1;return{s3:n<<31|o>>>1,s2:e<<31|n>>>1,s1:t<<31|e>>>1,s0:t>>>1^Xt<<24&-(r&1)}},m=t=>(t>>>0&255)<<24|(t>>>8&255)<<16|(t>>>16&255)<<8|t>>>24&255|0;function Qt(t){t.reverse();let e=t[15]&1,n=0;for(let o=0;o<t.length;o++){let r=t[o];t[o]=r>>>1|n,n=(r&1)<<7}return t[0]^=-e&225,t}var te=t=>t>64*1024?8:t>1024?4:2,q=class{constructor(e,n){this.blockLen=I,this.outputLen=I,this.s0=0,this.s1=0,this.s2=0,this.s3=0,this.finished=!1,e=G(e),y(e,16);let o=W(e),r=o.getUint32(0,!1),s=o.getUint32(4,!1),c=o.getUint32(8,!1),i=o.getUint32(12,!1),f=[];for(let p=0;p<128;p++)f.push({s0:m(r),s1:m(s),s2:m(c),s3:m(i)}),{s0:r,s1:s,s2:c,s3:i}=$t(r,s,c,i);let h=te(n||1024);if(![1,2,4,8].includes(h))throw new Error("ghash: invalid window size, expected 2, 4 or 8");this.W=h;let a=128/h,l=this.windowSize=2**h,d=[];for(let p=0;p<a;p++)for(let x=0;x<l;x++){let w=0,g=0,b=0,F=0;for(let A=0;A<h;A++){if(!(x>>>h-A-1&1))continue;let{s0:Q,s1:kt,s2:Ot,s3:Kt}=f[h*p+A];w^=Q,g^=kt,b^=Ot,F^=Kt}d.push({s0:w,s1:g,s2:b,s3:F})}this.t=d}_updateBlock(e,n,o,r){e^=this.s0,n^=this.s1,o^=this.s2,r^=this.s3;let{W:s,t:c,windowSize:i}=this,f=0,h=0,u=0,a=0,l=(1<<s)-1,d=0;for(let p of[e,n,o,r])for(let x=0;x<4;x++){let w=p>>>8*x&255;for(let g=8/s-1;g>=0;g--){let b=w>>>s*g&l,{s0:F,s1:A,s2:P,s3:Q}=c[d*i+b];f^=F,h^=A,u^=P,a^=Q,d+=1}}this.s0=f,this.s1=h,this.s2=u,this.s3=a}update(e){N(this),e=G(e),y(e);let n=B(e),o=Math.floor(e.length/I),r=e.length%I;for(let s=0;s<o;s++)this._updateBlock(n[s*4+0],n[s*4+1],n[s*4+2],n[s*4+3]);return r&&(ct.set(e.subarray(o*I)),this._updateBlock(H[0],H[1],H[2],H[3]),U(H)),this}destroy(){let{t:e}=this;for(let n of e)n.s0=0,n.s1=0,n.s2=0,n.s3=0}digestInto(e){N(this),rt(e,this),this.finished=!0;let{s0:n,s1:o,s2:r,s3:s}=this,c=B(e);return c[0]=n,c[1]=o,c[2]=r,c[3]=s,e}digest(){let e=new Uint8Array(I);return this.digestInto(e),this.destroy(),e}},st=class extends q{constructor(e,n){e=G(e),y(e);let o=Qt(v(e));super(o,n),U(o)}update(e){e=G(e),N(this);let n=B(e),o=e.length%I,r=Math.floor(e.length/I);for(let s=0;s<r;s++)this._updateBlock(m(n[s*4+3]),m(n[s*4+2]),m(n[s*4+1]),m(n[s*4+0]));return o&&(ct.set(e.subarray(r*I)),this._updateBlock(m(H[3]),m(H[2]),m(H[1]),m(H[0])),U(H)),this}digestInto(e){N(this),rt(e,this),this.finished=!0;let{s0:n,s1:o,s2:r,s3:s}=this,c=B(e);return c[0]=n,c[1]=o,c[2]=r,c[3]=s,e.reverse()}};function _t(t){let e=(o,r)=>t(r,o.length).update(G(o)).digest(),n=t(new Uint8Array(16),0);return e.outputLen=n.outputLen,e.blockLen=n.blockLen,e.create=(o,r)=>t(o,r),e}var it=_t((t,e)=>new q(t,e)),ee=_t((t,e)=>new st(t,e));var ht=16,ne=4,J=new Uint8Array(ht),oe=283;function at(t){return t<<1^oe&-(t>>7)}function It(t,e){let n=0;for(;e>0;e>>=1)n^=t&-(e&1),t=at(t);return n}var re=(()=>{let t=new Uint8Array(256);for(let n=0,o=1;n<256;n++,o^=at(o))t[n]=o;let e=new Uint8Array(256);e[0]=99;for(let n=0;n<255;n++){let o=t[255-n];o|=o<<8,e[t[n]]=(o^o>>4^o>>5^o>>6^o>>7^99)&255}return U(t),e})();var se=t=>t<<24|t>>>8,ft=t=>t<<8|t>>>24;function ce(t,e){if(t.length!==256)throw new Error("Wrong sbox length");let n=new Uint32Array(256).map((h,u)=>e(t[u])),o=n.map(ft),r=o.map(ft),s=r.map(ft),c=new Uint32Array(256*256),i=new Uint32Array(256*256),f=new Uint16Array(256*256);for(let h=0;h<256;h++)for(let u=0;u<256;u++){let a=h*256+u;c[a]=n[h]^o[u],i[a]=r[h]^s[u],f[a]=t[h]<<8|t[u]}return{sbox:t,sbox2:f,T0:n,T1:o,T2:r,T3:s,T01:c,T23:i}}var Ct=ce(re,t=>It(t,3)<<24|t<<16|t<<8|It(t,2));var ie=(()=>{let t=new Uint8Array(16);for(let e=0,n=1;e<16;e++,n=at(n))t[e]=n;return t})();function fe(t){y(t);let e=t.length;if(![16,24,32].includes(e))throw new Error("aes: invalid key size, should be 16, 24 or 32, got "+e);let{sbox2:n}=Ct,o=[];z(t)||o.push(t=v(t));let r=B(t),s=r.length,c=f=>j(n,f,f,f,f),i=new Uint32Array(e+28);i.set(r);for(let f=s;f<i.length;f++){let h=i[f-1];f%s===0?h=c(se(h))^ie[f/s-1]:s>6&&f%s===4&&(h=c(h)),i[f]=i[f-s]^h}return U(...o),i}function X(t,e,n,o,r,s){return t[n<<8&65280|o>>>8&255]^e[r>>>8&65280|s>>>24&255]}function j(t,e,n,o,r){return t[e&255|n&65280]|t[o>>>16&255|r>>>16&65280]<<16}function St(t,e,n,o,r){let{sbox2:s,T01:c,T23:i}=Ct,f=0;e^=t[f++],n^=t[f++],o^=t[f++],r^=t[f++];let h=t.length/4-2;for(let p=0;p<h;p++){let x=t[f++]^X(c,i,e,n,o,r),w=t[f++]^X(c,i,n,o,r,e),g=t[f++]^X(c,i,o,r,e,n),b=t[f++]^X(c,i,r,e,n,o);e=x,n=w,o=g,r=b}let u=t[f++]^j(s,e,n,o,r),a=t[f++]^j(s,n,o,r,e),l=t[f++]^j(s,o,r,e,n),d=t[f++]^j(s,r,e,n,o);return{s0:u,s1:a,s2:l,s3:d}}function $(t,e,n,o,r){y(n,ht),y(o),r=Ut(o.length,r);let s=n,c=B(s),i=W(s),f=B(o),h=B(r),u=e?0:12,a=o.length,l=i.getUint32(u,e),{s0:d,s1:p,s2:x,s3:w}=St(t,c[0],c[1],c[2],c[3]);for(let b=0;b+4<=f.length;b+=4)h[b+0]=f[b+0]^d,h[b+1]=f[b+1]^p,h[b+2]=f[b+2]^x,h[b+3]=f[b+3]^w,l=l+1>>>0,i.setUint32(u,l,e),{s0:d,s1:p,s2:x,s3:w}=St(t,c[0],c[1],c[2],c[3]);let g=ht*Math.floor(f.length/ne);if(g<a){let b=new Uint32Array([d,p,x,w]),F=Lt(b);for(let A=g,P=0;A<a;A++,P++)r[A]=o[A]^F[P];U(b)}return r}function he(t,e,n,o,r){let s=r?r.length:0,c=t.create(n,o.length+s);r&&c.update(r);let i=Ht(8*o.length,8*s,e);c.update(o),c.update(i);let f=c.digest();return U(i),f}var Tt=Bt({blockSize:16,nonceLength:12,tagLength:16,varSizeNonce:!0},function(e,n,o){if(n.length<8)throw new Error("aes/gcm: invalid nonce length");let r=16;function s(i,f,h){let u=he(it,!1,i,h,o);for(let a=0;a<f.length;a++)u[a]^=f[a];return u}function c(){let i=fe(e),f=J.slice(),h=J.slice();if($(i,!1,h,h,f),n.length===12)h.set(n);else{let a=J.slice(),l=W(a);Y(l,8,BigInt(n.length*8),!1);let d=it.create(f).update(n).update(a);d.digestInto(h),d.destroy()}let u=$(i,!1,h,J);return{xk:i,authKey:f,counter:h,tagMask:u}}return{encrypt(i){let{xk:f,authKey:h,counter:u,tagMask:a}=c(),l=new Uint8Array(i.length+r),d=[f,h,u,a];z(i)||d.push(i=v(i)),$(f,!1,u,i,l.subarray(0,i.length));let p=s(h,a,l.subarray(0,l.length-r));return d.push(p),l.set(p,i.length),U(...d),l},decrypt(i){let{xk:f,authKey:h,counter:u,tagMask:a}=c(),l=[f,h,a,u];z(i)||l.push(i=v(i));let d=i.subarray(0,-r),p=i.subarray(-r),x=s(h,a,d);if(l.push(x),!Et(x,p))throw new Error("aes/gcm: invalid ghash tag");let w=$(f,!1,u,d);return U(...l),w}}});return Wt(ae);})();

if (typeof globalThis !== "undefined" && typeof KDNoble !== "undefined") globalThis.KDNoble = KDNoble;

// ==== 来源：userscript/crypto-pure.js ====
/**
 * 密钥坞 KeyDock · 油猴脚本专用加密后端 crypto-pure.js
 *
 * 与 app/web/shared/crypto.js 的函数名、参数、错误码、密文格式完全一致，
 * 但底层不使用 Web Crypto（HTTP 页面没有 crypto.subtle），改用随包携带的
 * @noble/hashes 1.8.0 与 @noble/ciphers 1.3.0（均 MIT，见 vendor/noble/）。
 *
 * 与原生后端的差异只有一点：MK / WK / VK 以 Uint8Array 句柄传递，
 * 而不是不可导出的 CryptoKey。调用方（vault.js）只把这些对象原样传回，
 * 不做任何属性访问，因此两者可互换。
 *
 * 随机数仍只用 crypto.getRandomValues（非安全上下文同样可用），
 * 禁止 Math.random；算法参数不得裁剪。
 */
(function (root) {
  'use strict';

  // ---------- 常量（必须与 shared/crypto.js 一致） ----------
  var KDF_ITER = 600000;
  var SALT_LEN = 16;
  var IV_LEN = 12;
  var INFO_AUTH = 'keydock-auth-v1';
  var INFO_WRAP = 'keydock-wrap-v1';
  var RK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var RK_GROUPS = 6;
  var RK_GROUP_LEN = 5;
  var CIPHER_VERSION = 1;
  var AAD_VK = 'keydock-vk';
  var KEY_LEN = 32;

  // Tampermonkey 在 @grant 模式下会把整段脚本包进函数作用域，
  // vendor 束里的 var KDNoble 可能是局部变量而不是 globalThis 属性，故两种都查。
  var noble = (typeof KDNoble !== 'undefined' && KDNoble) || root.KDNoble;
  if (!noble || !noble.pbkdf2 || !noble.sha256 || !noble.hkdf || !noble.gcm) {
    throw new Error('KDCrypto: 缺少纯 JS 加密束（KDNoble）');
  }
  if (!root.crypto || typeof root.crypto.getRandomValues !== 'function') {
    throw new Error('KDCrypto: 当前环境不支持 crypto.getRandomValues');
  }

  var encoder = new TextEncoder();
  var decoder = new TextDecoder();

  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  function utf8Encode(s) { return encoder.encode(s); }
  function utf8Decode(bytes) { return decoder.decode(bytes); }

  function toBytes(v) {
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return null;
  }

  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return out;
  }

  // 生成 n 个密码学随机字节；仅使用 getRandomValues。
  function randomBytes(n) {
    if (typeof n !== 'number' || !isFinite(n) || n < 0 || Math.floor(n) !== n) {
      throw kdError('BAD_LENGTH', '随机字节数必须为非负整数');
    }
    var out = new Uint8Array(n);
    root.crypto.getRandomValues(out);
    return out;
  }

  function b64encode(u8) {
    var bytes = toBytes(u8);
    if (bytes === null) throw kdError('BAD_BASE64', '待编码数据必须为字节数组');
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    if (typeof root.btoa === 'function') return root.btoa(bin);
    return Buffer.from(bytes).toString('base64');
  }

  function b64decode(s) {
    if (typeof s !== 'string') throw kdError('BAD_BASE64', 'Base64 必须为字符串');
    if (s.length === 0) return new Uint8Array(0);
    if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
      throw kdError('BAD_BASE64', '非法 Base64 字符串');
    }
    var bin;
    try {
      bin = (typeof root.atob === 'function')
        ? root.atob(s)
        : Buffer.from(s, 'base64').toString('binary');
    } catch (e) {
      throw kdError('BAD_BASE64', '非法 Base64 字符串');
    }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesEqual(a, b) {
    var x = toBytes(a);
    var y = toBytes(b);
    if (x === null || y === null || x.length !== y.length) return false;
    var diff = 0;
    for (var i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
  }

  function checkKey(key) {
    var k = toBytes(key);
    if (k === null || k.length !== KEY_LEN) {
      throw kdError('BAD_KEY', '密钥必须为 32 字节');
    }
    return k;
  }

  // ---------- 密钥派生 ----------

  // PBKDF2-SHA256 派生 MasterKey（返回 32 字节句柄，不进入任何存储）。
  async function deriveMaster(password, salt, iter) {
    if (typeof password !== 'string') {
      throw kdError('EMPTY_PASSWORD', '主密码必须为字符串');
    }
    var pw = password.normalize ? password.normalize('NFC') : password;
    if (pw.length === 0) throw kdError('EMPTY_PASSWORD', '主密码不能为空');

    var s = toBytes(salt);
    if (s === null || s.length !== SALT_LEN) {
      throw kdError('BAD_SALT', 'salt 长度必须为 ' + SALT_LEN + ' 字节');
    }
    var it = (iter === undefined || iter === null) ? KDF_ITER : iter;
    if (typeof it !== 'number' || !isFinite(it) || Math.floor(it) !== it || it < 100000) {
      throw kdError('BAD_ITER', '迭代次数必须为不小于 100000 的整数');
    }

    // 让出一次事件循环，便于界面先画出「正在解锁」再开始计算。
    await Promise.resolve();
    var bits = noble.pbkdf2(noble.sha256, utf8Encode(pw), s, { c: it, dkLen: KEY_LEN });
    return new Uint8Array(bits);
  }

  // HKDF-SHA256 派生 32 字节 AuthKey。
  async function deriveAuth(mk) {
    var k = checkKey(mk);
    var out = noble.hkdf(noble.sha256, k, new Uint8Array(32), utf8Encode(INFO_AUTH), KEY_LEN);
    return new Uint8Array(out);
  }

  // HKDF-SHA256 派生 32 字节包装密钥。
  async function deriveWrapKey(mk) {
    var k = checkKey(mk);
    var out = noble.hkdf(noble.sha256, k, new Uint8Array(32), utf8Encode(INFO_WRAP), KEY_LEN);
    return new Uint8Array(out);
  }

  // ---------- 库密钥包装 ----------

  async function newVaultKey() {
    return randomBytes(KEY_LEN);
  }

  async function encBytes(key, plain, aadBytes) {
    var k = checkKey(key);
    var iv = randomBytes(IV_LEN);
    var ct = noble.gcm(k, iv, aadBytes).encrypt(toBytes(plain) || new Uint8Array(0));
    return JSON.stringify({
      v: CIPHER_VERSION,
      iv: b64encode(iv),
      ct: b64encode(new Uint8Array(ct))
    });
  }

  function parseCipher(s) {
    if (typeof s !== 'string') throw kdError('DECRYPT_FAILED', '密文必须为字符串');
    var obj;
    try { obj = JSON.parse(s); } catch (e) { throw kdError('DECRYPT_FAILED', '密文不是合法 JSON'); }
    if (!obj || typeof obj !== 'object') throw kdError('DECRYPT_FAILED', '密文结构非法');
    if (obj.v !== CIPHER_VERSION) throw kdError('BAD_VERSION', '不支持的密文版本: ' + obj.v);
    if (typeof obj.iv !== 'string' || typeof obj.ct !== 'string') {
      throw kdError('DECRYPT_FAILED', '密文字段缺失');
    }
    var iv, ct;
    try {
      iv = b64decode(obj.iv);
      ct = b64decode(obj.ct);
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '密文字段不是合法 Base64');
    }
    if (iv.length !== IV_LEN) throw kdError('DECRYPT_FAILED', 'IV 长度非法');
    return { iv: iv, ct: ct };
  }

  async function wrapVK(wk, vk) {
    var raw = checkKey(vk);
    return encBytes(wk, raw, utf8Encode(AAD_VK));
  }

  async function unwrapVK(wk, s) {
    var k = checkKey(wk);
    var c = parseCipher(s);
    var raw;
    try {
      raw = noble.gcm(k, c.iv, utf8Encode(AAD_VK)).decrypt(c.ct);
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '库密钥解包失败');
    }
    if (!raw || raw.length !== KEY_LEN) throw kdError('DECRYPT_FAILED', '解包后的库密钥长度非法');
    return new Uint8Array(raw);
  }

  // ---------- 条目加解密 ----------

  function itemAAD(id, rev) {
    return String(id) + ':' + String(rev);
  }

  async function encItem(vk, obj, aad) {
    if (typeof aad !== 'string') throw kdError('BAD_AAD', 'AAD 必须为字符串');
    return encBytes(vk, utf8Encode(JSON.stringify(obj)), utf8Encode(aad));
  }

  async function decItem(vk, s, aad) {
    if (typeof aad !== 'string') throw kdError('DECRYPT_FAILED', 'AAD 必须为字符串');
    var k = checkKey(vk);
    var c = parseCipher(s);
    var plain;
    try {
      plain = noble.gcm(k, c.iv, utf8Encode(aad)).decrypt(c.ct);
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '条目解密失败');
    }
    var text;
    try { text = utf8Decode(new Uint8Array(plain)); } catch (e) {
      throw kdError('DECRYPT_FAILED', '条目明文不是合法 UTF-8');
    }
    try { return JSON.parse(text); } catch (e) {
      throw kdError('DECRYPT_FAILED', '条目明文不是合法 JSON');
    }
  }

  // ---------- 恢复密钥 ----------

  function newRecoveryKey() {
    var total = RK_GROUPS * RK_GROUP_LEN;
    var bytes = randomBytes(total);
    var groups = [];
    for (var g = 0; g < RK_GROUPS; g++) {
      var part = '';
      for (var i = 0; i < RK_GROUP_LEN; i++) {
        part += RK_ALPHABET.charAt(bytes[g * RK_GROUP_LEN + i] % RK_ALPHABET.length);
      }
      groups.push(part);
    }
    return groups.join('-');
  }

  function parseRecoveryKey(s) {
    if (typeof s !== 'string') throw kdError('BAD_RECOVERY_KEY', '恢复密钥必须为字符串');
    var text = s.toUpperCase().replace(/[\s-]/g, '');
    var total = RK_GROUPS * RK_GROUP_LEN;
    if (text.length !== total) {
      throw kdError('BAD_RECOVERY_KEY', '恢复密钥长度必须为 ' + total + ' 个字符');
    }
    for (var i = 0; i < text.length; i++) {
      if (RK_ALPHABET.indexOf(text.charAt(i)) < 0) {
        throw kdError('BAD_RECOVERY_KEY', '恢复密钥含非法字符: ' + text.charAt(i));
      }
    }
    var groups = [];
    for (var g = 0; g < RK_GROUPS; g++) {
      groups.push(text.slice(g * RK_GROUP_LEN, (g + 1) * RK_GROUP_LEN));
    }
    return groups.join('-');
  }

  async function deriveFromRecovery(rk, salt, iter) {
    return deriveMaster(parseRecoveryKey(rk), salt, iter);
  }

  var api = {
    backend: 'pure',
    KDF_ITER: KDF_ITER,
    SALT_LEN: SALT_LEN,
    IV_LEN: IV_LEN,
    INFO_AUTH: INFO_AUTH,
    INFO_WRAP: INFO_WRAP,
    RK_ALPHABET: RK_ALPHABET,
    RK_GROUPS: RK_GROUPS,
    RK_GROUP_LEN: RK_GROUP_LEN,
    CIPHER_VERSION: CIPHER_VERSION,

    randomBytes: randomBytes,
    b64encode: b64encode,
    b64decode: b64decode,
    bytesEqual: bytesEqual,

    deriveMaster: deriveMaster,
    deriveAuth: deriveAuth,
    deriveWrapKey: deriveWrapKey,
    newVaultKey: newVaultKey,
    wrapVK: wrapVK,
    unwrapVK: unwrapVK,
    encItem: encItem,
    decItem: decItem,
    itemAAD: itemAAD,
    newRecoveryKey: newRecoveryKey,
    parseRecoveryKey: parseRecoveryKey,
    deriveFromRecovery: deriveFromRecovery,

    // 仅供测试：固定 IV 加密，返回含 tag 密文的小写 hex。
    _test: {
      encWithIV: async function (key, plain, iv, aad) {
        var k = checkKey(key);
        var p = toBytes(plain);
        var ivb = toBytes(iv);
        if (p === null || ivb === null) throw kdError('BAD_INPUT', 'plain/iv 必须为字节数组');
        if (ivb.length !== IV_LEN) throw kdError('BAD_IV', 'IV 长度必须为 12 字节');
        var aadBytes;
        if (aad === undefined || aad === null) aadBytes = new Uint8Array(0);
        else if (typeof aad === 'string') aadBytes = utf8Encode(aad);
        else {
          aadBytes = toBytes(aad);
          if (aadBytes === null) throw kdError('BAD_INPUT', 'AAD 类型非法');
        }
        var ct = noble.gcm(k, ivb, aadBytes).encrypt(p);
        return toHex(new Uint8Array(ct));
      }
    }
  };

  root.KDCrypto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ==== 来源：app/web/shared/api.js ====
/**
 * 密钥坞 KeyDock · API 客户端 shared/api.js
 *
 * 同一份文件供管理后台（<script>）与油猴脚本（构建时拼接）使用；
 * Node 18+ 可用 require() 加载，测试时注入假 fetch。
 *
 * 设计约定：
 *   - 不访问 document / window.localStorage；令牌读写、fetch 全部由调用方注入。
 *   - 所有错误统一为 KDApiError（err.name === 'KDApiError'）。
 *   - 网络失败与超时：status=0、code='NETWORK'。
 */
(function (root) {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;
  var DEFAULT_TIMEOUT = 15000;

  // 把 ArrayBuffer / TypedArray 统一成 ArrayBuffer，供 rawBody 直接作为请求体。
  function toArrayBuffer(value) {
    if (value instanceof ArrayBuffer) return value;
    if (ArrayBuffer.isView(value)) {
      // 部分实现要求 ArrayBuffer 视图，这里复制出独立缓冲区，避免共享底层内存。
      return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    }
    return value;
  }

  // 构造统一的 API 错误对象。
  function apiError(status, code, message, retryAfter) {
    var err = new Error(message || code || '请求失败');
    err.name = 'KDApiError';
    err.status = status;
    err.code = code || ('HTTP_' + status);
    if (retryAfter !== undefined && retryAfter !== null) {
      err.retryAfter = retryAfter;
    }
    return err;
  }

  /**
   * 创建 API 客户端。
   * @param {Object} opts {baseURL, deviceId, fetch, getToken, setToken, onUnauthorized}
   */
  function create(opts) {
    opts = opts || {};
    var baseURL = typeof opts.baseURL === 'string' ? opts.baseURL : '';
    var deviceId = typeof opts.deviceId === 'string' ? opts.deviceId : '';
    var fetchFn = opts.fetch;
    if (!fetchFn && typeof root.fetch === 'function') {
      fetchFn = root.fetch.bind(root);
    }
    if (typeof fetchFn !== 'function') {
      throw new Error('KDApi: 缺少 fetch 注入');
    }
    var getToken = typeof opts.getToken === 'function' ? opts.getToken : function () { return ''; };
    var setToken = typeof opts.setToken === 'function' ? opts.setToken : function () {};
    var onUnauthorized = typeof opts.onUnauthorized === 'function' ? opts.onUnauthorized : null;
    // 默认超时可由调用方覆盖：油猴脚本用 5 秒判离线（DESIGN 6.5）。
    var defaultTimeout = typeof opts.timeout === 'number' ? opts.timeout : DEFAULT_TIMEOUT;

    // 令牌到期时间（毫秒），从 token 类响应中的 expiresAt 记录。
    var expiresAt = 0;
    // 同一时刻只允许一次静默续签。
    var refreshing = null;

    var AbortCtl = root.AbortController ||
      (typeof AbortController !== 'undefined' ? AbortController : null);

    // 拼接完整 URL；baseURL 为空表示同源；逻辑路径统一挂到 /api/v1 下。
    function fullURL(path) {
      if (/^https?:\/\//i.test(path)) return path;
      var base = baseURL.replace(/\/+$/, '');
      var p = path.charAt(0) === '/' ? path : '/' + path;
      if (p === '/api/v1' || p.indexOf('/api/v1/') === 0) return base + p;
      return base + '/api/v1' + p;
    }

    // 发起一次请求（内部方法）。
    async function request(method, path, body, o) {
      o = o || {};
      var auth = o.auth !== false;
      var raw = !!o.raw;
      var timeout = typeof o.timeout === 'number' ? o.timeout : defaultTimeout;
      // rawBody 与 JSON body 互斥；同时给出时以 rawBody 为准。
      var hasRawBody = o.rawBody !== undefined && o.rawBody !== null;

      var headers = {
        'X-KD-Device': deviceId,
        'Content-Type': hasRawBody ? 'application/octet-stream' : 'application/json'
      };
      var token = getToken();
      if (auth && token) {
        headers.Authorization = 'Bearer ' + token;
      }

      var init = { method: method, headers: headers, cache: 'no-store' };
      if (hasRawBody) {
        // 直接使用原始字节，不做 JSON.stringify。
        init.body = toArrayBuffer(o.rawBody);
      } else if (body !== undefined && body !== null) {
        init.body = typeof body === 'string' ? body : JSON.stringify(body);
      }

      var controller = null;
      var timer = null;
      var timeoutPromise = null;
      if (timeout > 0) {
        if (AbortCtl) {
          controller = new AbortCtl();
          init.signal = controller.signal;
        }
        timeoutPromise = new Promise(function (_, reject) {
          timer = setTimeout(function () {
            if (controller) {
              try { controller.abort(); } catch (e) { /* 忽略 */ }
            }
            reject(apiError(0, 'NETWORK', '请求超时'));
          }, timeout);
        });
      }

      var res;
      try {
        var pending = fetchFn(fullURL(path), init);
        res = timeoutPromise ? await Promise.race([pending, timeoutPromise]) : await pending;
      } catch (e) {
        if (e && e.name === 'KDApiError') throw e;
        throw apiError(0, 'NETWORK', '无法连接服务端');
      } finally {
        if (timer) clearTimeout(timer);
      }

      var status = res.status;

      // 204 无响应体。
      if (status === 204) {
        await maybeRefresh(path, auth);
        return null;
      }

      if (!res.ok) {
        var data = null;
        try {
          var errText = await res.text();
          data = errText ? JSON.parse(errText) : null;
        } catch (e) {
          data = null;
        }
        var errObj = data && data.error ? data.error : null;
        var code = (errObj && errObj.code) ? errObj.code : ('HTTP_' + status);
        var message = (errObj && errObj.message) ? errObj.message : (res.statusText || code);
        var retryAfter = errObj && errObj.retryAfter !== undefined
          ? errObj.retryAfter
          : (data && data.retryAfter !== undefined ? data.retryAfter : undefined);
        if (status === 401 && auth && getToken() && onUnauthorized) {
          try { onUnauthorized(); } catch (e) { /* 回调异常不影响原错误 */ }
        }
        throw apiError(status, code, message, retryAfter);
      }

      if (raw) {
        var buf = await res.arrayBuffer();
        await maybeRefresh(path, auth);
        return buf;
      }

      var text = await res.text();
      var parsed = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          throw apiError(status, 'BAD_JSON', '响应不是合法 JSON');
        }
      }

      // init/login/recover/token refresh 均返回 {token, expiresAt}。
      if (parsed && typeof parsed === 'object' &&
          typeof parsed.token === 'string' && parsed.token) {
        setToken(parsed.token);
        if (typeof parsed.expiresAt === 'number') {
          expiresAt = parsed.expiresAt;
        }
      }

      await maybeRefresh(path, auth);
      return parsed;
    }

    // 令牌剩余有效期不足 24 小时时，静默续签一次。
    async function maybeRefresh(path, auth) {
      if (!auth || path === '/token/refresh') return;
      if (!expiresAt) return;
      if (Date.now() < expiresAt - DAY_MS) return;
      if (!getToken()) return;
      if (!refreshing) {
        refreshing = request('POST', '/token/refresh', undefined, {
          auth: true, timeout: defaultTimeout
        }).catch(function () {
          // 静默续签失败不影响业务请求；401 时由 onUnauthorized 处理。
          return null;
        }).then(function (v) {
          refreshing = null;
          return v;
        });
      }
      await refreshing;
    }

    return {
      call: function (method, path, body, options) {
        return request(method, path, body, options || {});
      },
      // 供逻辑模块清空/读取令牌（vault.lock 使用）；不改变 call 的签名。
      getToken: getToken,
      setToken: setToken
    };
  }

  var api = { create: create, KDApiError: apiError };
  root.KDApi = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ==== 来源：app/web/shared/psl.js ====
/**
 * 密钥坞 KeyDock · 公共后缀识别 psl.js
 *
 * 提供一个精简版公共后缀表与 baseDomain(host)：
 *   - 浏览器脚本可直接 <script> 加载，得到 window.KDPsl；
 *   - 油猴脚本构建时拼接；
 *   - Node 18+ 通过 require() 使用。
 *
 * 后缀表来源：Mozilla Public Suffix List（https://publicsuffix.org/）精简，
 * 原数据以 MPL-2.0 许可发布（https://mozilla.org/MPL/2.0/）。
 * 仅保留本项目需要用到的通用顶级域、常见国家和地区二级后缀、中国省级后缀与常见托管域名。
 */
(function (root) {
  'use strict';

  // 内置公共后缀（只读）。为此处的“后缀”本身也是可注册域名，
  // 例如 com.cn 的主域名就是 com.cn，而 a.com.cn 的主域名是 a.com.cn。
  var SUFFIXES = [
    // 通用顶级域
    'com', 'net', 'org', 'info', 'biz', 'xyz', 'top', 'io', 'dev', 'app',
    'cn', 'edu', 'gov', 'mil', 'int', 'arpa', 'name', 'pro', 'mobi', 'asia',
    'online', 'site', 'store', 'tech', 'cloud', 'ai', 'me', 'tv', 'cc', 'ws',
    'vip', 'club', 'shop', 'space', 'website', 'live', 'life', 'world', 'today',
    'news', 'blog', 'link', 'click', 'run', 'fun', 'icu', 'lol', 'love', 'work',
    'art', 'design', 'email', 'group', 'team', 'digital', 'media', 'agency',
    'studio', 'network', 'systems', 'solutions', 'services', 'software', 'codes',
    'page', 'wiki', 'host', 'global', 'zone', 'center', 'company', 'finance',
    'bank', 'insurance', 'capital', 'money', 'exchange', 'market', 'trading',
    'properties', 'estate', 'rentals', 'casa', 'land', 'farm', 'garden', 'city',
    'town', 'house', 'homes', 'expert', 'guru', 'ninja', 'rocks', 'cool', 'best',
    'plus', 'one', 'now', 'press', 'review', 'reviews', 'science', 'education',
    'school', 'academy', 'university', 'college', 'institute', 'foundation',
    'charity', 'care', 'health', 'clinic', 'hospital', 'doctor', 'dental',
    'pharmacy', 'fitness', 'gym', 'yoga', 'travel', 'tours', 'hotel', 'hotels',
    'restaurant', 'cafe', 'bar', 'pub', 'beer', 'wine', 'food', 'kitchen',
    'recipes', 'menu', 'catering', 'coffee', 'tea', 'organic', 'green', 'eco',
    'energy', 'solar', 'power', 'engineering', 'construction', 'builders',
    'contractors', 'plumbing', 'electrician', 'cleaning', 'repair', 'glass',
    'furniture', 'lighting', 'paint', 'tools', 'equipment', 'supply', 'supplies',
    'parts', 'auto', 'cars', 'motorcycle', 'bike', 'boats', 'yachts', 'flights',
    'taxi', 'limo', 'rent', 'realtor', 'realty', 'flowers', 'gifts', 'jewelry',
    'watches', 'shoes', 'clothing', 'fashion', 'beauty', 'hair', 'skin',
    'makeup', 'perfume', 'toys', 'games', 'play', 'sports', 'soccer',
    'basketball', 'tennis', 'golf', 'fishing', 'hockey', 'cricket', 'rugby',
    'racing', 'dance', 'music', 'band', 'video', 'photo', 'photography',
    'graphics', 'gallery', 'museum', 'theater', 'theatre', 'cinema', 'movie',
    'film', 'radio', 'book', 'books', 'library', 'courses', 'training',
    'degree', 'math', 'physics', 'chemistry', 'biology', 'medicine', 'credit',
    'loans', 'mortgage', 'tax', 'accounting', 'legal', 'lawyer', 'attorney',
    'law', 'police', 'fire', 'security', 'protection', 'alarm', 'locksmith',
    'moving', 'storage', 'shipping', 'logistics', 'delivery', 'courier',
    'express', 'transport', 'truck', 'freight', 'cargo', 'export', 'import',
    'trade', 'business', 'enterprise', 'industries', 'industrial',
    'manufacturing', 'factory', 'consulting', 'management', 'marketing',
    'advertising', 'productions', 'communications', 'support', 'help', 'guide',
    'tips', 'deals', 'sale', 'market', 'mall', 'outlet', 'discount', 'coupon',
    'free', 'cheap',

    // 中国：类别域与 34 个省级后缀
    'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
    'bj.cn', 'tj.cn', 'he.cn', 'sx.cn', 'nm.cn', 'ln.cn', 'jl.cn', 'hl.cn',
    'sh.cn', 'js.cn', 'zj.cn', 'ah.cn', 'fj.cn', 'jx.cn', 'sd.cn', 'ha.cn',
    'hb.cn', 'hn.cn', 'gd.cn', 'gx.cn', 'hi.cn', 'cq.cn', 'sc.cn', 'gz.cn',
    'yn.cn', 'xz.cn', 'sn.cn', 'gs.cn', 'qh.cn', 'nx.cn', 'xj.cn',
    'tw.cn', 'hk.cn', 'mo.cn',

    // 常见国家和地区二级后缀
    'com.hk', 'net.hk', 'org.hk', 'edu.hk', 'gov.hk',
    'com.mo', 'com.tw', 'org.tw', 'net.tw', 'edu.tw', 'gov.tw',
    'co.jp', 'or.jp', 'ne.jp', 'ac.jp', 'go.jp',
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk',
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
    'co.nz', 'net.nz', 'org.nz', 'ac.nz',
    'co.kr', 'or.kr', 'ne.kr', 'go.kr',
    'com.sg', 'net.sg', 'org.sg', 'edu.sg', 'gov.sg',
    'com.my', 'com.ph', 'com.vn', 'co.id', 'co.th', 'com.pk', 'com.bd',
    'com.np', 'com.lk', 'com.sa', 'com.ae', 'com.eg', 'co.za', 'co.il',
    'com.br', 'com.mx', 'com.ar', 'com.tr', 'com.ua', 'com.pl', 'co.in',
    'net.in', 'org.in', 'gen.in', 'firm.in', 'ind.in',

    // 常见托管/云平台域名（按需把整个二级域视作后缀）
    'github.io', 'gitee.io', 'gitlab.io', 'vercel.app', 'netlify.app',
    'pages.dev', 'workers.dev', 'herokuapp.com', 'firebaseapp.com',
    'web.app', 'appspot.com', 'azurewebsites.net', 'blogspot.com'
  ];

  Object.freeze(SUFFIXES);
  var SUFFIX_SET = Object.create(null);
  for (var i = 0; i < SUFFIXES.length; i++) SUFFIX_SET[SUFFIXES[i]] = true;

  // 构造统一错误对象。
  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  // 严格校验 IPv4：四段十进制，每段 0-255。
  function isIPv4(s) {
    var parts = s.split('.');
    if (parts.length !== 4) return false;
    for (var i = 0; i < 4; i++) {
      if (!/^\d{1,3}$/.test(parts[i])) return false;
      var n = Number(parts[i]);
      if (n > 255) return false;
    }
    return true;
  }

  // 校验 IPv6：支持压缩写法 ::，不支持内嵌 IPv4 与 zone id。
  function isIPv6(s) {
    s = s.toLowerCase();
    if (s.indexOf(':') < 0) return false;
    if (s.indexOf('%') >= 0) return false;
    if (s.indexOf(':::') >= 0) return false;

    var parts = s.split('::');
    if (parts.length > 2) return false;
    var left = parts[0] === '' ? [] : parts[0].split(':');
    var right = parts.length === 2 ? (parts[1] === '' ? [] : parts[1].split(':')) : [];
    var total = left.length + right.length;

    var all = left.concat(right);
    for (var i = 0; i < all.length; i++) {
      if (!/^[0-9a-f]{1,4}$/.test(all[i])) return false;
    }
    if (parts.length === 2) {
      // 有 :: 时至少压缩一组，总组数不得超过 7。
      return total <= 7;
    }
    return total === 8;
  }

  function isIP(host) {
    if (typeof host !== 'string') return false;
    var s = host.trim();
    if (s.charAt(0) === '[' && s.charAt(s.length - 1) === ']') s = s.slice(1, -1);
    return isIPv4(s) || isIPv6(s);
  }

  // 去掉端口：支持 host:port 与 [ipv6]:port；裸 IPv6 不当作端口处理。
  function stripPort(host) {
    if (host.charAt(0) === '[') {
      var end = host.indexOf(']');
      if (end < 0) throw kdError('BAD_HOST', 'IPv6 方括号不完整');
      var inner = host.slice(1, end);
      var rest = host.slice(end + 1);
      if (rest !== '' && !/^:\d{1,5}$/.test(rest)) {
        throw kdError('BAD_HOST', '主机名端口非法');
      }
      return inner;
    }
    if (isIPv6(host)) return host;
    var idx = host.lastIndexOf(':');
    if (idx >= 0) {
      var port = host.slice(idx + 1);
      var head = host.slice(0, idx);
      if (/^\d{1,5}$/.test(port) && head.indexOf(':') < 0) return head;
    }
    return host;
  }

  // 取主域名：去端口、转小写、去结尾点；IP/单标签主机名原样返回；其余取「后缀 + 1 级」。
  function baseDomain(host) {
    if (typeof host !== 'string') throw kdError('BAD_HOST', '主机名必须为字符串');
    var s = host.trim().toLowerCase();
    if (s === '') throw kdError('BAD_HOST', '主机名不能为空');

    s = stripPort(s);
    // 去掉一个结尾的点（FQDN 写法）。
    if (s.length > 1 && s.charAt(s.length - 1) === '.') s = s.slice(0, -1);
    if (s === '') throw kdError('BAD_HOST', '主机名不能为空');

    // IP 与单标签主机名（localhost、nas 等）原样返回。
    if (isIP(s)) return s;
    if (s.indexOf('.') < 0) return s;

    // 本身是公共后缀时直接返回（如 com.cn）。
    if (SUFFIX_SET[s]) return s;

    var labels = s.split('.');
    // 从最短后缀开始匹配，得到可注册后缀后返回「后缀 + 1 级」。
    for (var i = 1; i < labels.length; i++) {
      var suffix = labels.slice(i).join('.');
      if (SUFFIX_SET[suffix]) {
        return labels.slice(i - 1).join('.');
      }
    }
    // 未知后缀：保守取最后两段。
    return labels.slice(labels.length - 2).join('.');
  }

  var api = {
    baseDomain: baseDomain,
    isIP: isIP,
    SUFFIXES: SUFFIXES
  };

  root.KDPsl = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ==== 来源：app/web/js/vault.js ====
/**
 * 密钥坞 KeyDock · 密码库逻辑模块 js/vault.js
 *
 * 管理后台与测试共用；不访问 document / window.localStorage，
 * 令牌与网络由注入的 KDApi 客户端负责，时钟与迭代次数可注入。
 */
(function (root) {
  'use strict';

  var BAD_URL_RE = /^https?:\/\/[^\s/]+/i;
  // 「永不保存」记录使用固定 AAD，防止与账号/分组密文互相挪用。
  var NEVER_SAVE_AAD = 'keydock-never-save';

  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  function kdConflict(message) {
    var err = new Error(message || '冲突');
    err.name = 'KDConflict';
    err.code = 'CONFLICT';
    return err;
  }

  // 从网址中取主机名；URL 不可用时退回正则。
  function hostOf(url) {
    if (typeof url !== 'string') return '';
    try {
      if (typeof root.URL === 'function') {
        return new root.URL(url).host;
      }
    } catch (e) { /* 继续用正则 */ }
    var m = /^https?:\/\/([^\s/?#]+)/i.exec(url);
    return m ? m[1].replace(/^.*@/, '') : '';
  }

  /**
   * 创建密码库。
   * @param {Object} opts {api, crypto, now, iter, offlineSink, onUnlockMaterial}
   *   offlineSink(payload)：推送因网络失败时把密文交给调用方入队，返回 'ok' 表示已入队；
   *   onUnlockMaterial({kdfSalt,kdfIter,wrappedVK})：登录成功后交出离线解锁材料。
   */
  function create(opts) {
    opts = opts || {};
    var api = opts.api;
    var C = opts.crypto || root.KDCrypto;
    if (!api || typeof api.call !== 'function') throw new Error('KDVault: 缺少 api');
    if (!C) throw new Error('KDVault: 缺少 crypto');
    var now = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    var iter = (opts.iter === undefined || opts.iter === null) ? C.KDF_ITER : opts.iter;
    var offlineSink = typeof opts.offlineSink === 'function' ? opts.offlineSink : null;
    var onUnlockMaterial = typeof opts.onUnlockMaterial === 'function' ? opts.onUnlockMaterial : null;

    var state = 'unknown';
    var vk = null;
    var items = {};
    var groups = {};
    // 永不保存记录：id -> {id, host, cipher}；只保存在内存，重新解锁时从 sync 拉取。
    var never = {};
    var cursor = 0;
    var lastSyncAt = 0;

    function needUnlocked() {
      if (state !== 'unlocked' || !vk) throw kdError('LOCKED', '密码库已锁定');
    }

    function resetCache() {
      items = {};
      groups = {};
      never = {};
      cursor = 0;
      lastSyncAt = 0;
    }

    function randomId() {
      var bytes = C.randomBytes(16);
      return C.b64encode(bytes)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    }

    function publicItem(e) {
      return {
        id: e.id, rev: e.rev, updatedAt: e.updatedAt,
        title: e.title || '', url: e.url || '', username: e.username || '',
        password: e.password || '', groupId: e.groupId || '',
        // 离线保存：已写本机、等联网补传（管理后台不显示，脚本据此提示）。
        pending: !!e.pending
      };
    }

    function publicDeleted(e) {
      var it = publicItem(e);
      it.deletedAt = e.deletedAt || 0;
      return it;
    }

    // 把服务端 item 合并进内存缓存（解密失败时尽量保留旧明文）。
    // 密文一并保留，供离线时写本地缓存快照（snapshot）。
    async function applyItem(it) {
      var prev = items[it.id];
      var entry = {
        id: it.id, rev: it.rev, updatedAt: it.updatedAt,
        deleted: !!it.deleted, deletedAt: it.deletedAt || 0,
        cipher: it.cipher || (prev ? prev.cipher : ''),
        title: prev ? prev.title : '', url: prev ? prev.url : '',
        username: prev ? prev.username : '', password: prev ? prev.password : '',
        groupId: prev ? prev.groupId : ''
      };
      if (it.cipher) {
        try {
          var plain = await C.decItem(vk, it.cipher, C.itemAAD(it.id, it.rev));
          if (plain && typeof plain === 'object') {
            entry.title = plain.title || '';
            entry.url = plain.url || '';
            entry.username = plain.username || '';
            entry.password = plain.password || '';
            entry.groupId = plain.groupId || '';
          }
        } catch (e) {
          // 解不开时保留旧明文；删除条目通常无需解密。
        }
      }
      items[it.id] = entry;
    }

    async function applyGroup(g) {
      var prev = groups[g.id];
      var entry = {
        id: g.id, sort: g.sort, updatedAt: g.updatedAt,
        deleted: !!g.deleted, cipher: g.cipher || (prev ? prev.cipher : ''),
        name: prev ? prev.name : ''
      };
      if (g.cipher) {
        try {
          var plain = await C.decItem(vk, g.cipher, C.itemAAD(g.id, 1));
          if (plain && typeof plain === 'object') entry.name = plain.name || '';
        } catch (e) { /* 保留旧名称 */ }
      }
      groups[g.id] = entry;
    }

    // 主机名规范化：去掉首尾空白与 www. 前缀（与「永不保存」的 id 规则一致）。
    function normalizeNeverHost(host) {
      var h = String(host === undefined || host === null ? '' : host).trim();
      h = h.replace(/^www\./i, '');
      return h;
    }

    // id = 'ns-' + base64url(host)；base64 去填充，长度不足 8 位追加 '-pad'。
    function newNeverId(host) {
      var encoded = '';
      if (typeof TextEncoder === 'function') {
        var bytes = new TextEncoder().encode(host);
        encoded = C.b64encode(bytes);
      } else {
        encoded = C.b64encode(new Uint8Array(0));
      }
      encoded = encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      var id = 'ns-' + encoded;
      // 服务端要求 8–64 位；超长主机名截断编码部分，避免超过上限。
      if (id.length > 64) id = id.slice(0, 64);
      while (id.length < 8) id += '-pad';
      return id;
    }

    // 应用服务端下发的一条永不保存记录；解密失败只跳过该条。
    async function applyNeverSave(n) {
      if (!n || !n.id) return;
      if (n.deleted) {
        delete never[n.id];
        return;
      }
      if (!n.cipher) {
        delete never[n.id];
        return;
      }
      try {
        var plain = await C.decItem(vk, n.cipher, NEVER_SAVE_AAD);
        var host = plain && typeof plain === 'object' ? normalizeNeverHost(plain.host) : '';
        if (!host) {
          delete never[n.id];
          return;
        }
        never[n.id] = { id: String(n.id), host: host, cipher: String(n.cipher || '') };
      } catch (e) {
        // AAD / 密文不符按「密文损坏」跳过，不中断整个列表。
        console.warn('KDVault: 永不保存记录解密失败，已跳过', n.id);
      }
    }

    function neverList() {
      var out = [];
      for (var key in never) {
        if (!Object.prototype.hasOwnProperty.call(never, key)) continue;
        out.push({ id: never[key].id, host: never[key].host });
      }
      out.sort(function (a, b) {
        return a.host < b.host ? -1 : (a.host > b.host ? 1 : 0);
      });
      return out;
    }

    // 推送一条永不保存变更；失败时抛出，调用方不保留本地变更。
    async function pushNeverSave(payload) {
      var res = await api.call('POST', '/sync/push', { neverSave: [payload] });
      var result = res && res.results && res.results[0];
      if (!result) throw kdError('PUSH_FAILED', '服务端未返回推送结果');
      if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
        cursor = result.serverAt;
      }
      if (result.status === 'rejected') {
        throw kdError(result.code || 'REJECTED', '推送被拒绝：' + (result.code || ''));
      }
      return result;
    }

    async function addNeverSave(host) {
      needUnlocked();
      var h = normalizeNeverHost(host);
      if (!h) throw kdError('BAD_HOST', '网站主机名为空');
      var id = newNeverId(h);
      // 同 host 幂等：已存在直接返回，不重复推送。
      if (never[id]) return { id: id, host: never[id].host };
      var cipher = await C.encItem(vk, { host: h }, NEVER_SAVE_AAD);
      await pushNeverSave({ id: id, cipher: cipher, deleted: false });
      never[id] = { id: id, host: h };
      return { id: id, host: h };
    }

    async function removeNeverSave(id) {
      needUnlocked();
      id = String(id === undefined || id === null ? '' : id);
      if (!never[id]) throw kdError('NOT_FOUND', '该网站不在永不保存列表');
      await pushNeverSave({ id: id, cipher: '', deleted: true });
      delete never[id];
    }

    // 循环拉取直到 more=false。
    async function sync() {
      needUnlocked();
      for (var loop = 0; loop < 1000; loop++) {
        var res = await api.call('GET', '/sync?since=' + encodeURIComponent(String(cursor)));
        if (!res) break;
        var list = res.items || [];
        for (var i = 0; i < list.length; i++) await applyItem(list[i]);
        var glist = res.groups || [];
        for (var j = 0; j < glist.length; j++) await applyGroup(glist[j]);
        var nlist = res.neverSave || [];
        for (var k = 0; k < nlist.length; k++) await applyNeverSave(nlist[k]);
        var nextCursor = typeof res.cursor === 'number' ? res.cursor : cursor;
        var prevCursor = cursor;
        if (nextCursor > cursor) cursor = nextCursor;
        if (!res.more) break;
        if (cursor === prevCursor) {
          // cursor 未前进且 more=true，避免死循环。
          break;
        }
      }
      lastSyncAt = now();
    }

    // 导出当前内存中的密文快照，供脚本写入本地缓存；解密后的明文不导出。
    function snapshot() {
      var out = { cursor: cursor, lastSyncAt: lastSyncAt, items: [], groups: [], neverSave: [] };
      var key;
      for (key in items) {
        if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
        var it = items[key];
        out.items.push({
          id: it.id, rev: it.rev, updatedAt: it.updatedAt,
          deleted: !!it.deleted, deletedAt: it.deletedAt || 0, cipher: it.cipher || ''
        });
      }
      for (key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        out.groups.push({
          id: g.id, rev: 1, updatedAt: g.updatedAt, sort: g.sort,
          deleted: !!g.deleted, cipher: g.cipher || ''
        });
      }
      for (key in never) {
        if (!Object.prototype.hasOwnProperty.call(never, key)) continue;
        if (!never[key].cipher) continue;
        out.neverSave.push({
          id: never[key].id, rev: 1, updatedAt: 0, deleted: false, cipher: never[key].cipher
        });
      }
      return out;
    }

    // 用本地缓存快照恢复内存数据；解密失败的条目按「密文损坏」跳过。
    async function hydrate(snap) {
      needUnlocked();
      resetCache();
      if (!snap) return;
      cursor = typeof snap.cursor === 'number' ? snap.cursor : 0;
      lastSyncAt = typeof snap.lastSyncAt === 'number' ? snap.lastSyncAt : 0;
      var list = snap.items || [];
      for (var i = 0; i < list.length; i++) await applyItem(list[i]);
      var glist = snap.groups || [];
      for (var j = 0; j < glist.length; j++) await applyGroup(glist[j]);
      var nlist = snap.neverSave || [];
      for (var k = 0; k < nlist.length; k++) await applyNeverSave(nlist[k]);
    }

    // 离线解锁：用缓存的 kdfSalt/kdfIter 与 wrappedVK 在本地解出库密钥（DESIGN 4.5 方案 A）。
    // 主密码与 AuthKey 都不落盘；解不开按 AUTH_FAILED 处理（主密码已在本机之外改过时需联网重新登录）。
    async function unlockOffline(password, material, snap) {
      if (!material || !material.kdfSalt || !material.kdfIter || !material.wrappedVK) {
        throw kdError('NO_OFFLINE_DATA', '本机没有缓存解锁参数');
      }
      var kdfSalt;
      try {
        kdfSalt = C.b64decode(String(material.kdfSalt));
      } catch (e) {
        throw kdError('NO_OFFLINE_DATA', '本机缓存的解锁参数已损坏');
      }
      var mk = await C.deriveMaster(String(password), kdfSalt, material.kdfIter);
      var wk = await C.deriveWrapKey(mk);
      var vaultKey;
      try {
        vaultKey = await C.unwrapVK(wk, String(material.wrappedVK));
      } catch (e) {
        throw kdError('AUTH_FAILED', '主密码错误');
      }
      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      await hydrate(snap);
      return true;
    }

    // 推送一条 item；superseded 时更新缓存并抛 KDConflict。
    async function pushItem(payload, localEntry) {
      var res;
      try {
        res = await api.call('POST', '/sync/push', { items: [payload] });
      } catch (e) {
        // 离线：密文入队、本地先落地，联网后由 pushQueued 补传（DESIGN 6.5）。
        if (e && e.code === 'NETWORK' && offlineSink && offlineSink(payload) === 'ok') {
          localEntry.pending = true;
          items[payload.id] = localEntry;
          return localEntry;
        }
        throw e;
      }
      var result = res && res.results && res.results[0];
      if (!result) throw kdError('PUSH_FAILED', '服务端未返回推送结果');
      if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
        cursor = result.serverAt;
      }
      if (result.status === 'rejected') {
        throw kdError(result.code || 'REJECTED', '推送被拒绝：' + (result.code || ''));
      }
      if (result.status === 'superseded') {
        if (result.current) await applyItem(result.current);
        var err = kdConflict('该账号已在其他设备修改');
        err.current = result.current || null;
        throw err;
      }
      items[payload.id] = localEntry;
      return localEntry;
    }

    // 推送一条 group；冲突时同样更新缓存并抛 KDConflict。
    async function pushGroup(payload, localEntry) {
      var res = await api.call('POST', '/sync/push', { groups: [payload] });
      var result = res && res.results && res.results[0];
      if (!result) throw kdError('PUSH_FAILED', '服务端未返回推送结果');
      if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
        cursor = result.serverAt;
      }
      if (result.status === 'rejected') {
        throw kdError(result.code || 'REJECTED', '推送被拒绝：' + (result.code || ''));
      }
      if (result.status === 'superseded') {
        if (result.current) await applyGroup(result.current);
        throw kdConflict('该分组已在其他设备修改');
      }
      groups[payload.id] = localEntry;
      return localEntry;
    }

    // 补传离线队列里的密文，逐条发送，返回 [{id, status, code}]：
    //   ok（accepted/unchanged）/ superseded（服务端版本胜出，旧版已进历史）/
    //   rejected（服务端拒绝，含 BAD_PAYLOAD）/ retry（网络失败，调用方保留队列）。
    async function pushQueued(payloads) {
      needUnlocked();
      var out = [];
      var list = payloads || [];
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (!p || !p.id || !p.cipher) {
          out.push({ id: p && p.id, status: 'rejected', code: 'BAD_PAYLOAD' });
          continue;
        }
        var body = {
          id: p.id, cipher: p.cipher, rev: p.rev,
          updatedAt: p.updatedAt, deleted: !!p.deleted
        };
        var res;
        try {
          res = await api.call('POST', '/sync/push', { items: [body] });
        } catch (e) {
          if (e && e.code === 'NETWORK') {
            out.push({ id: p.id, status: 'retry', code: 'NETWORK' });
            continue;
          }
          out.push({ id: p.id, status: 'rejected', code: (e && e.code) || 'PUSH_FAILED' });
          continue;
        }
        var result = res && res.results && res.results[0];
        if (!result) {
          out.push({ id: p.id, status: 'retry', code: 'PUSH_FAILED' });
          continue;
        }
        if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
          cursor = result.serverAt;
        }
        if (result.status === 'superseded') {
          if (result.current) await applyItem(result.current);
          out.push({ id: p.id, status: 'superseded', code: 'CONFLICT' });
        } else if (result.status === 'rejected') {
          out.push({ id: p.id, status: 'rejected', code: result.code || 'REJECTED' });
        } else {
          // 补传成功后立即回填本地，当前页面即可使用（与在线 pushItem 一致）。
          await applyItem({
            id: p.id, rev: p.rev, updatedAt: p.updatedAt,
            deleted: !!p.deleted, cipher: p.cipher
          });
          out.push({ id: p.id, status: 'ok' });
        }
      }
      return out;
    }

    async function saveItem(input) {
      needUnlocked();
      input = input || {};
      var url = String(input.url || '').trim();
      if (!BAD_URL_RE.test(url)) throw kdError('BAD_URL', '网址必须以 http:// 或 https:// 开头');
      var title = String(input.title || '').trim();
      if (!title) title = hostOf(url);
      var username = String(input.username || '');
      var password = String(input.password || '');
      var groupId = String(input.groupId || '');

      var id = input.id ? String(input.id) : randomId();
      var prev = input.id ? items[id] : null;
      if (input.id && (!prev || prev.deleted)) throw kdError('NOT_FOUND', '账号不存在');
      var rev = prev ? prev.rev + 1 : 1;
      var updatedAt = now();
      var plain = { title: title, url: url, username: username, password: password, groupId: groupId };
      var cipher = await C.encItem(vk, plain, C.itemAAD(id, rev));
      var entry = {
        id: id, rev: rev, updatedAt: updatedAt, deleted: false, deletedAt: 0,
        cipher: cipher,
        title: title, url: url, username: username, password: password, groupId: groupId
      };
      return pushItem({
        id: id, cipher: cipher, rev: rev, updatedAt: updatedAt, deleted: false
      }, entry).then(publicItem);
    }

    async function deleteItem(id) {
      needUnlocked();
      var prev = items[id];
      if (!prev || prev.deleted) throw kdError('NOT_FOUND', '账号不存在');
      var rev = prev.rev + 1;
      var updatedAt = now();
      var plain = {
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      var cipher = await C.encItem(vk, plain, C.itemAAD(id, rev));
      var entry = {
        id: id, rev: rev, updatedAt: updatedAt, deleted: true, deletedAt: updatedAt,
        cipher: cipher,
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      await pushItem({ id: id, cipher: cipher, rev: rev, updatedAt: updatedAt, deleted: true }, entry);
    }

    async function undeleteItem(id) {
      needUnlocked();
      var prev = items[id];
      if (!prev || !prev.deleted) throw kdError('NOT_FOUND', '已删除账号不存在');
      var rev = prev.rev + 1;
      var updatedAt = now();
      var plain = {
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      var cipher = await C.encItem(vk, plain, C.itemAAD(id, rev));
      var entry = {
        id: id, rev: rev, updatedAt: updatedAt, deleted: false, deletedAt: 0,
        cipher: cipher,
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      await pushItem({ id: id, cipher: cipher, rev: rev, updatedAt: updatedAt, deleted: false }, entry);
    }

    async function saveGroup(input) {
      needUnlocked();
      input = input || {};
      var name = String(input.name || '').trim();
      if (name.length < 1 || name.length > 20) {
        throw kdError('BAD_GROUP_NAME', '分组名称须为 1–20 个字符');
      }
      var id = input.id ? String(input.id) : randomId();
      var prev = input.id ? groups[id] : null;
      if (input.id && (!prev || prev.deleted)) throw kdError('NOT_FOUND', '分组不存在');
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        if (g.deleted || g.id === id) continue;
        if (g.name === name) throw kdError('DUP_GROUP_NAME', '已有同名分组');
      }
      var sort = prev ? prev.sort : nextGroupSort();
      var updatedAt = now();
      var cipher = await C.encItem(vk, { name: name }, C.itemAAD(id, 1));
      var entry = {
        id: id, name: name, sort: sort, updatedAt: updatedAt, deleted: false, cipher: cipher
      };
      await pushGroup({ id: id, cipher: cipher, sort: sort, updatedAt: updatedAt, deleted: false }, entry);
      return { id: id, name: name, sort: sort };
    }

    function nextGroupSort() {
      var max = 0;
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        if (groups[key].sort > max) max = groups[key].sort;
      }
      return max + 1;
    }

    async function deleteGroup(id) {
      needUnlocked();
      var g = groups[id];
      if (!g || g.deleted) throw kdError('NOT_FOUND', '分组不存在');
      // 先逐条把组内账号改为未分组（每条 rev+1 并推送）。
      var list = [];
      for (var key in items) {
        if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
        if (!items[key].deleted && items[key].groupId === id) list.push(items[key]);
      }
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        await saveItem({
          id: it.id, title: it.title, url: it.url, username: it.username,
          password: it.password, groupId: ''
        });
      }
      var updatedAt = now();
      var cipher = await C.encItem(vk, { name: g.name }, C.itemAAD(id, 1));
      var entry = { id: id, name: g.name, sort: g.sort, updatedAt: updatedAt, deleted: true, cipher: cipher };
      await pushGroup({ id: id, cipher: cipher, sort: g.sort, updatedAt: updatedAt, deleted: true }, entry);
    }

    async function history(id) {
      needUnlocked();
      var list = await api.call('GET', '/items/' + encodeURIComponent(id) + '/history');
      list = list || [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var he = list[i];
        var row = {
          historyId: he.id, replacedAt: he.replacedAt, reason: he.reason,
          password: null, title: null, username: null, url: null
        };
        try {
          var plain = await C.decItem(vk, he.cipher, C.itemAAD(id, he.rev));
          if (plain && typeof plain === 'object') {
            row.password = plain.password === undefined ? null : plain.password;
            row.title = plain.title === undefined ? null : plain.title;
            row.username = plain.username === undefined ? null : plain.username;
            row.url = plain.url === undefined ? null : plain.url;
          }
        } catch (e) {
          // 解不开的条目 password 保持 null。
        }
        out.push(row);
      }
      return out;
    }

    async function restoreHistory(id, historyId) {
      needUnlocked();
      var current = items[id];
      if (!current || current.deleted) throw kdError('NOT_FOUND', '账号不存在');
      var list = await api.call('GET', '/items/' + encodeURIComponent(id) + '/history');
      list = list || [];
      var he = null;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].id) === String(historyId)) { he = list[i]; break; }
      }
      if (!he) throw kdError('NOT_FOUND', '历史版本不存在');
      var plain;
      try {
        plain = await C.decItem(vk, he.cipher, C.itemAAD(id, he.rev));
      } catch (e) {
        throw kdError('DECRYPT_FAILED', '历史版本无法解密');
      }
      var rev = current.rev + 1;
      var updatedAt = now();
      var data = {
        title: plain.title || '', url: plain.url || '',
        username: plain.username || '', password: plain.password || '',
        groupId: plain.groupId || ''
      };
      var cipher = await C.encItem(vk, data, C.itemAAD(id, rev));
      await api.call('POST', '/items/' + encodeURIComponent(id) + '/restore', {
        historyId: he.id, cipher: cipher, rev: rev, updatedAt: updatedAt
      });
      current.rev = rev;
      current.updatedAt = updatedAt;
      current.deleted = false;
      current.deletedAt = 0;
      current.title = data.title;
      current.url = data.url;
      current.username = data.username;
      current.password = data.password;
      current.groupId = data.groupId;
      return publicItem(current);
    }

    function groupsList() {
      var out = [];
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        if (g.deleted) continue;
        out.push({ id: g.id, name: g.name, sort: g.sort });
      }
      out.sort(function (a, b) {
        if (a.sort !== b.sort) return a.sort - b.sort;
        return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
      });
      return out;
    }

    function activeItems() {
      var out = [];
      for (var key in items) {
        if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
        if (!items[key].deleted) out.push(items[key]);
      }
      return out;
    }

    function filtered(query) {
      query = query || {};
      var group = query.group === undefined ? 'all' : String(query.group);
      var q = String(query.q || '').trim().toLowerCase();
      var out = [];
      var list = activeItems();
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (group === 'none') {
          if (it.groupId) continue;
        } else if (group !== 'all' && it.groupId !== group) {
          continue;
        }
        if (q) {
          var hay = (it.title + '\n' + it.url + '\n' + it.username).toLowerCase();
          if (hay.indexOf(q) < 0) continue;
        }
        out.push(it);
      }
      out.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      return out.map(publicItem);
    }

    function counts() {
      var result = { all: 0, none: 0 };
      var list = groupsList();
      for (var i = 0; i < list.length; i++) result[list[i].id] = 0;
      var act = activeItems();
      for (var j = 0; j < act.length; j++) {
        var it = act[j];
        result.all += 1;
        if (!it.groupId) result.none += 1;
        else if (Object.prototype.hasOwnProperty.call(result, it.groupId)) result[it.groupId] += 1;
      }
      return result;
    }

    function probe() {
      if (state === 'unlocked') return Promise.resolve(state);
      return api.call('GET', '/status', null, { auth: false }).then(function (res) {
        state = (res && res.inited) ? 'locked' : 'uninit';
        return state;
      });
    }

    async function init(password, deviceName) {
      var kdfSalt = C.randomBytes(C.SALT_LEN);
      var rkSalt = C.randomBytes(C.SALT_LEN);
      var vaultKey = await C.newVaultKey();
      var mk = await C.deriveMaster(password, kdfSalt, iter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var wrappedVK = await C.wrapVK(wk, vaultKey);
      var recoveryKey = C.newRecoveryKey();
      var rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, iter);
      var rkAuth = await C.deriveAuth(rkMk);
      var rkWk = await C.deriveWrapKey(rkMk);
      var wrappedVKRk = await C.wrapVK(rkWk, vaultKey);

      await api.call('POST', '/init', {
        kdfSalt: C.b64encode(kdfSalt),
        kdfIter: iter,
        authKey: C.b64encode(authKey),
        wrappedVK: wrappedVK,
        rkSalt: C.b64encode(rkSalt),
        rkAuth: C.b64encode(rkAuth),
        wrappedVKRk: wrappedVKRk,
        deviceName: deviceName || ''
      }, { auth: false });

      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      lastSyncAt = now();
      return { recoveryKey: recoveryKey };
    }

    async function unlock(password, deviceName, opts) {
      var pre = await api.call('GET', '/prelogin', null, { auth: false });
      var kdfSalt = C.b64decode(pre.kdfSalt);
      var mk = await C.deriveMaster(password, kdfSalt, pre.kdfIter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var res = await api.call('POST', '/login', {
        authKey: C.b64encode(authKey),
        deviceName: deviceName || ''
      }, { auth: false });
      var vaultKey = await C.unwrapVK(wk, res.wrappedVK);
      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      if (onUnlockMaterial) {
        onUnlockMaterial({ kdfSalt: pre.kdfSalt, kdfIter: pre.kdfIter, wrappedVK: res.wrappedVK });
      }
      // 脚本端可传 skipSync：先用本地密文快照立即可用，同步交给后台。
      if (!(opts && opts.skipSync)) await sync();
      return true;
    }

    async function recover(recoveryKey, newPassword, deviceName) {
      var pre = await api.call('GET', '/recover/prelogin', null, { auth: false });
      var oldSalt = C.b64decode(pre.rkSalt);
      var oldMk = await C.deriveFromRecovery(recoveryKey, oldSalt, pre.kdfIter);
      var oldRkAuth = await C.deriveAuth(oldMk);
      var oldRkWk = await C.deriveWrapKey(oldMk);
      // recover/prelogin 返回当前 wrappedVKRk，用旧恢复密钥解出库密钥 VK。
      // 解不开说明恢复密钥不正确（或密文损坏），统一按认证失败处理。
      var vaultKey;
      try {
        vaultKey = await C.unwrapVK(oldRkWk, pre.wrappedVKRk);
      } catch (e) {
        throw kdError('AUTH_FAILED', '恢复密钥错误');
      }

      var kdfSalt = C.randomBytes(C.SALT_LEN);
      var mk = await C.deriveMaster(newPassword, kdfSalt, pre.kdfIter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var wrappedVK = await C.wrapVK(wk, vaultKey);

      var rkSalt = C.randomBytes(C.SALT_LEN);
      var newRk = C.newRecoveryKey();
      var rkMk = await C.deriveFromRecovery(newRk, rkSalt, pre.kdfIter);
      var rkAuthNew = await C.deriveAuth(rkMk);
      var rkWk = await C.deriveWrapKey(rkMk);
      var wrappedVKRk = await C.wrapVK(rkWk, vaultKey);

      await api.call('POST', '/recover', {
        rkAuth: C.b64encode(oldRkAuth),
        kdfSalt: C.b64encode(kdfSalt),
        authKey: C.b64encode(authKey),
        wrappedVK: wrappedVK,
        rkSalt: C.b64encode(rkSalt),
        rkAuthNew: C.b64encode(rkAuthNew),
        wrappedVKRk: wrappedVKRk,
        deviceName: deviceName || ''
      }, { auth: false });

      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      await sync();
      return { recoveryKey: newRk };
    }

    // 修改主密码：验证旧密码 → rekey/begin → 用旧 VK 解密全部密文 →
    // 生成新密钥与新恢复密钥 → 用新 VK 全量重加密 → rekey/commit。
    // onStep({step,total?,done?,message}) 供 UI 渲染日志与进度。
    async function changeMasterPassword(oldPw, newPw, onStep) {
      needUnlocked();
      var step = typeof onStep === 'function' ? onStep : function () {};

      step({ step: 'verify', message: '验证当前主密码' });
      var pre = await api.call('GET', '/prelogin', null, { auth: false });
      var oldSalt = C.b64decode(pre.kdfSalt);
      var oldMk = await C.deriveMaster(oldPw, oldSalt, pre.kdfIter);
      var oldAuth = await C.deriveAuth(oldMk);

      var begin;
      try {
        begin = await api.call('POST', '/rekey/begin', { authKey: C.b64encode(oldAuth) });
      } catch (e) {
        if (e && e.code === 'AUTH_FAILED') throw kdError('AUTH_FAILED', '当前主密码错误');
        if (e && e.code === 'REKEY_IN_PROGRESS') {
          throw kdError('REKEY_IN_PROGRESS', '已有进行中的修改，请 10 分钟后再试');
        }
        throw e;
      }
      if (!begin) throw kdError('REKEY_FAILED', '服务端未返回 rekey 数据');
      step({ step: 'backup', message: '服务端自动备份 → ' + (begin.backup || '（未命名备份）') });

      var oldVaultKey = vk;
      var srcItems = begin.items || [];
      var srcHistory = begin.history || [];
      var srcGroups = begin.groups || [];
      var srcNever = begin.neverSave || [];

      // 先用旧库密钥解开全部密文（含已删除条目的密文与历史版本）。
      var decItems = [];
      var i;
      for (i = 0; i < srcItems.length; i++) {
        var it = srcItems[i];
        var itemPlain = null;
        if (it.cipher) itemPlain = await C.decItem(oldVaultKey, it.cipher, C.itemAAD(it.id, it.rev));
        if (!itemPlain && !it.deleted) throw kdError('DECRYPT_FAILED', '账号密文无法解密：' + it.id);
        decItems.push({ meta: it, plain: itemPlain });
      }
      var decHistory = [];
      for (i = 0; i < srcHistory.length; i++) {
        var he = srcHistory[i];
        if (!he.cipher) throw kdError('DECRYPT_FAILED', '历史版本密文缺失：' + he.id);
        var historyPlain = await C.decItem(oldVaultKey, he.cipher, C.itemAAD(he.itemId, he.rev));
        decHistory.push({ meta: he, plain: historyPlain });
      }
      var decGroups = [];
      for (i = 0; i < srcGroups.length; i++) {
        var gr = srcGroups[i];
        var groupPlain = null;
        if (gr.cipher) groupPlain = await C.decItem(oldVaultKey, gr.cipher, C.itemAAD(gr.id, 1));
        if (!groupPlain && !gr.deleted) throw kdError('DECRYPT_FAILED', '分组密文无法解密：' + gr.id);
        decGroups.push({ meta: gr, plain: groupPlain });
      }
      var decNever = [];
      for (i = 0; i < srcNever.length; i++) {
        var nv = srcNever[i];
        var neverPlain = null;
        if (nv.cipher) neverPlain = await C.decItem(oldVaultKey, nv.cipher, NEVER_SAVE_AAD);
        if (!neverPlain && !nv.deleted) throw kdError('DECRYPT_FAILED', '永不保存密文无法解密：' + nv.id);
        decNever.push({ meta: nv, plain: neverPlain });
      }

      step({ step: 'keys', message: '生成新的库密钥' });
      var kdfSalt = C.randomBytes(C.SALT_LEN);
      var newVaultKey = await C.newVaultKey();
      var mk = await C.deriveMaster(newPw, kdfSalt, pre.kdfIter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var wrappedVK = await C.wrapVK(wk, newVaultKey);
      // 用户已裁决：修改主密码后恢复密钥换新，旧恢复密钥立即作废。
      var rkSalt = C.randomBytes(C.SALT_LEN);
      var recoveryKey = C.newRecoveryKey();
      var rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, pre.kdfIter);
      var rkAuth = await C.deriveAuth(rkMk);
      var rkWk = await C.deriveWrapKey(rkMk);
      var wrappedVKRk = await C.wrapVK(rkWk, newVaultKey);

      var total = decItems.length + decHistory.length + decGroups.length + decNever.length;
      step({
        step: 'encrypt', total: total, done: 0,
        message: '重新加密 ' + total + ' 条记录（含历史版本）…'
      });
      var done = 0;
      async function tick() {
        done += 1;
        step({ step: 'encrypt', total: total, done: done });
      }

      var outItems = [];
      for (i = 0; i < decItems.length; i++) {
        var di = decItems[i];
        // 已删除条目允许空密文；未删除条目必须能重新加密。
        var itemCipher = di.plain
          ? await C.encItem(newVaultKey, di.plain, C.itemAAD(di.meta.id, di.meta.rev))
          : '';
        outItems.push({ id: di.meta.id, cipher: itemCipher });
        await tick();
      }
      var outHistory = [];
      for (i = 0; i < decHistory.length; i++) {
        var dh = decHistory[i];
        outHistory.push({
          id: dh.meta.id,
          cipher: await C.encItem(newVaultKey, dh.plain, C.itemAAD(dh.meta.itemId, dh.meta.rev))
        });
        await tick();
      }
      var outGroups = [];
      for (i = 0; i < decGroups.length; i++) {
        var dg = decGroups[i];
        var groupCipher = dg.plain
          ? await C.encItem(newVaultKey, dg.plain, C.itemAAD(dg.meta.id, 1))
          : '';
        outGroups.push({ id: dg.meta.id, cipher: groupCipher });
        await tick();
      }
      var outNever = [];
      for (i = 0; i < decNever.length; i++) {
        var dn = decNever[i];
        var neverCipher = dn.plain ? await C.encItem(newVaultKey, dn.plain, NEVER_SAVE_AAD) : '';
        outNever.push({ id: dn.meta.id, cipher: neverCipher });
        await tick();
      }

      step({ step: 'commit', message: '提交（单个事务）' });
      await api.call('POST', '/rekey/commit', {
        rekeyId: begin.rekeyId,
        vaultVersion: begin.vaultVersion,
        vault: {
          kdfSalt: C.b64encode(kdfSalt),
          kdfIter: pre.kdfIter,
          authKey: C.b64encode(authKey),
          wrappedVK: wrappedVK,
          rkSalt: C.b64encode(rkSalt),
          rkAuth: C.b64encode(rkAuth),
          wrappedVKRk: wrappedVKRk
        },
        items: outItems,
        history: outHistory,
        groups: outGroups,
        neverSave: outNever
      }, { timeout: 120000 });

      // 本地缓存按新库密钥重建；cursor 保留，避免下次同步全量重拉。
      function plainField(plain, prev, key, dflt) {
        if (plain && plain[key] !== undefined && plain[key] !== null) return plain[key];
        if (prev && prev[key] !== undefined && prev[key] !== null) return prev[key];
        return dflt;
      }
      var newItems = {};
      for (i = 0; i < decItems.length; i++) {
        var mi = decItems[i];
        var prevItem = items[mi.meta.id];
        newItems[mi.meta.id] = {
          id: mi.meta.id, rev: mi.meta.rev, updatedAt: mi.meta.updatedAt,
          deleted: !!mi.meta.deleted, deletedAt: mi.meta.deletedAt || 0,
          title: plainField(mi.plain, prevItem, 'title', ''),
          url: plainField(mi.plain, prevItem, 'url', ''),
          username: plainField(mi.plain, prevItem, 'username', ''),
          password: plainField(mi.plain, prevItem, 'password', ''),
          groupId: plainField(mi.plain, prevItem, 'groupId', '')
        };
      }
      var newGroups = {};
      for (i = 0; i < decGroups.length; i++) {
        var mg = decGroups[i];
        var prevGroup = groups[mg.meta.id];
        newGroups[mg.meta.id] = {
          id: mg.meta.id, sort: mg.meta.sort, updatedAt: mg.meta.updatedAt,
          deleted: !!mg.meta.deleted,
          name: plainField(mg.plain, prevGroup, 'name', '')
        };
      }
      var newNever = {};
      for (i = 0; i < decNever.length; i++) {
        var mn = decNever[i];
        if (mn.meta.deleted || !mn.plain) continue;
        var mnHost = normalizeNeverHost(mn.plain.host);
        if (mnHost) newNever[mn.meta.id] = { id: mn.meta.id, host: mnHost };
      }

      vk = newVaultKey;
      items = newItems;
      groups = newGroups;
      never = newNever;
      lastSyncAt = now();

      step({ step: 'done', message: '其他设备的令牌已失效' });
      // 新恢复密钥只通过返回值交给 UI 展示，不写入任何存储。
      return { recoveryKey: recoveryKey };
    }

    function lock() {
      state = 'locked';
      vk = null;
      resetCache();
      if (typeof api.setToken === 'function') api.setToken('');
    }

    // 导出库密钥原始字节：仅供油猴脚本把解锁状态暂存到本浏览器会话。
    // 管理后台使用原生 Web Crypto，VK 是不可导出的 CryptoKey，返回空串表示不支持。
    function exportVK() {
      needUnlocked();
      if (vk instanceof Uint8Array) return C.b64encode(vk);
      if (typeof ArrayBuffer !== 'undefined' && vk instanceof ArrayBuffer) {
        return C.b64encode(new Uint8Array(vk));
      }
      return '';
    }

    // 用暂存的库密钥恢复解锁状态；令牌由调用方通过 api.setToken 设置。
    function resumeVK(encoded) {
      var raw = null;
      try { raw = C.b64decode(String(encoded || '')); } catch (e) { raw = null; }
      if (raw && !(raw instanceof Uint8Array)) {
        try { raw = new Uint8Array(raw); } catch (e) { raw = null; }
      }
      if (!raw || raw.length !== 32) throw kdError('BAD_SESSION', '本机会话数据无效');
      vk = raw;
      resetCache();
      state = 'unlocked';
      lastSyncAt = now();
    }

    var vault = {
      probe: probe,
      init: init,
      unlock: unlock,
      recover: recover,
      lock: lock,
      exportVK: exportVK,
      resumeVK: resumeVK,
      sync: sync,
      items: function () { needUnlocked(); return activeItems().map(publicItem); },
      deleted: function () {
        needUnlocked();
        var out = [];
        for (var key in items) {
          if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
          if (items[key].deleted) out.push(publicDeleted(items[key]));
        }
        out.sort(function (a, b) { return b.deletedAt - a.deletedAt; });
        return out;
      },
      groups: function () { needUnlocked(); return groupsList(); },
      filter: function (query) { needUnlocked(); return filtered(query); },
      counts: function () { needUnlocked(); return counts(); },
      neverSave: function () { needUnlocked(); return neverList(); },
      addNeverSave: addNeverSave,
      removeNeverSave: removeNeverSave,
      saveItem: saveItem,
      deleteItem: deleteItem,
      undeleteItem: undeleteItem,
      saveGroup: saveGroup,
      deleteGroup: deleteGroup,
      history: history,
      restoreHistory: restoreHistory,
      changeMasterPassword: changeMasterPassword,
      // 离线支持（油猴脚本使用）：密文快照、离线解锁、队列补传。
      snapshot: snapshot,
      hydrate: hydrate,
      unlockOffline: unlockOffline,
      pushQueued: pushQueued
    };
    Object.defineProperty(vault, 'state', {
      enumerable: true,
      get: function () { return state; }
    });
    Object.defineProperty(vault, 'lastSyncAt', {
      enumerable: true,
      get: function () { return lastSyncAt; }
    });
    return vault;
  }

  var KDVault = { create: create };
  root.KDVault = KDVault;
  if (typeof module !== 'undefined' && module.exports) module.exports = KDVault;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ==== 来源：userscript/cache.js ====
/**
 * 密钥坞 KeyDock · 本地密文缓存与离线队列 userscript/cache.js
 *
 * 纯逻辑模块：存储读写全部由调用方注入（油猴脚本传入 GM_getValue / GM_setValue），
 * 因此可以在 Node 里直接单测。落盘内容只有密文与解密无关的元数据：
 *
 *   kd.cache   = {v, at, cursor, lastSyncAt, kdfSalt, kdfIter, wrappedVK,
 *                 items[], groups[], neverSave[]}         ← 同步密文快照
 *   kd.queue   = {v, attempts, nextAt, seq, items[], unlocks[], dropped[]}
 *   kd.offline = {v, fails, until}                        ← 离线主密码尝试计数
 *
 * 主密码、AuthKey、明文账号密码一律不写入。离线解锁靠缓存的 kdfSalt/kdfIter 与
 * wrappedVK（DESIGN 4.5 方案 A），断网时用主密码在本地解出库密钥。
 */
(function (root) {
  'use strict';

  var CACHE_KEY = 'kd.cache';
  var QUEUE_KEY = 'kd.queue';
  var OFFLINE_KEY = 'kd.offline';
  var VERSION = 1;

  // 体积上限按 JSON 字符数计（GM 存储保存的是字符串，字符数近似字节数）。
  var CACHE_LIMIT = 800000;
  var QUEUE_LIMIT = 400000;
  var MAX_QUEUE_ITEMS = 200;
  var MAX_UNLOCKS = 100;
  var MAX_DROPPED = 20;
  // 离线主密码连续失败 5 次锁 15 分钟（与服务端登录限流一致）。
  var MAX_FAILS = 5;
  var FAIL_LOCK_MS = 15 * 60 * 1000;
  // 重试退避：60 秒起翻倍，最长 10 分钟（PROJECT 8）。
  var BACKOFF_MIN = 60000;
  var BACKOFF_MAX = 600000;

  function isArray(v) {
    return Object.prototype.toString.call(v) === '[object Array]';
  }

  function toNum(v) {
    return typeof v === 'number' && isFinite(v) ? v : 0;
  }

  function toStr(v) {
    return typeof v === 'string' ? v : '';
  }

  function isId(v) {
    return typeof v === 'string' && v.length >= 1 && v.length <= 64;
  }

  // 只保留解密与合并需要的字段，避免把无用内容写进存储。
  function pickEntry(e) {
    if (!e || !isId(e.id)) return null;
    var out = {
      id: e.id,
      rev: toNum(e.rev),
      updatedAt: toNum(e.updatedAt),
      deleted: !!e.deleted,
      deletedAt: toNum(e.deletedAt),
      cipher: toStr(e.cipher)
    };
    if (typeof e.sort === 'number') out.sort = e.sort;
    return out;
  }

  function pickList(list) {
    var out = [];
    if (!isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var e = pickEntry(list[i]);
      if (e) out.push(e);
    }
    return out;
  }

  /**
   * 创建缓存/队列实例。
   * @param {Object} opts {get, set, now, cacheLimit, queueLimit}
   *   get(key) → string；set(key, text) → 是否写入成功（返回 false 表示超限/不可写）
   */
  function create(opts) {
    opts = opts || {};
    var get = typeof opts.get === 'function' ? opts.get : function () { return ''; };
    var set = typeof opts.set === 'function' ? opts.set : function () { return false; };
    var now = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    var cacheLimit = toNum(opts.cacheLimit) || CACHE_LIMIT;
    var queueLimit = toNum(opts.queueLimit) || QUEUE_LIMIT;

    // ---------- 存取基础 ----------

    function readRaw(key) {
      try {
        var v = get(key);
        return typeof v === 'string' ? v : '';
      } catch (e) {
        return '';
      }
    }

    // 解析失败、版本不符、结构不对都按「缓存损坏」处理：直接返回 null，联网后全量重拉。
    function readJSON(key) {
      var text = readRaw(key);
      if (!text) return null;
      var o = null;
      try {
        o = JSON.parse(text);
      } catch (e) {
        return null;
      }
      if (!o || o.v !== VERSION) return null;
      return o;
    }

    // 写入前先比对字符数；超限不写，保留旧值，避免写坏缓存。
    function writeLimited(key, obj, limit) {
      var text = '';
      try {
        text = JSON.stringify(obj);
      } catch (e) {
        return false;
      }
      if (text.length > limit) return false;
      try {
        return set(key, text) !== false;
      } catch (e) {
        return false;
      }
    }

    // ---------- 密文缓存 ----------

    function emptyCache() {
      return {
        cursor: 0, lastSyncAt: 0,
        kdfSalt: '', kdfIter: 0, wrappedVK: '',
        items: [], groups: [], neverSave: []
      };
    }

    function normalizeCache(o) {
      if (!o) return null;
      if (!isArray(o.items) || !isArray(o.groups) || !isArray(o.neverSave)) return null;
      return {
        cursor: toNum(o.cursor),
        lastSyncAt: toNum(o.lastSyncAt),
        kdfSalt: toStr(o.kdfSalt),
        kdfIter: toNum(o.kdfIter),
        wrappedVK: toStr(o.wrappedVK),
        items: pickList(o.items),
        groups: pickList(o.groups),
        neverSave: pickList(o.neverSave)
      };
    }

    // 读取缓存快照；干净启动或缓存损坏时返回 null。
    function readCache() {
      return normalizeCache(readJSON(CACHE_KEY));
    }

    function writeCache(rec) {
      var out = {
        v: VERSION, at: now(),
        cursor: rec.cursor, lastSyncAt: rec.lastSyncAt,
        kdfSalt: rec.kdfSalt, kdfIter: rec.kdfIter, wrappedVK: rec.wrappedVK,
        items: rec.items, groups: rec.groups, neverSave: rec.neverSave
      };
      return writeLimited(CACHE_KEY, out, cacheLimit);
    }

    // 保存一次同步得到的密文快照（保留已有的离线解锁材料）。
    function saveSnapshot(snap) {
      if (!snap) return false;
      var prev = readCache() || emptyCache();
      var rec = {
        cursor: toNum(snap.cursor),
        lastSyncAt: toNum(snap.lastSyncAt) || prev.lastSyncAt,
        kdfSalt: prev.kdfSalt, kdfIter: prev.kdfIter, wrappedVK: prev.wrappedVK,
        items: pickList(snap.items),
        groups: pickList(snap.groups),
        neverSave: pickList(snap.neverSave)
      };
      return writeCache(rec);
    }

    // 保存离线解锁材料：prelogin 的 kdfSalt/kdfIter 与 login 下发的 wrappedVK（都是密文/公开参数）。
    function saveUnlockMaterial(m) {
      if (!m) return false;
      var salt = toStr(m.kdfSalt);
      var iter = toNum(m.kdfIter);
      var wrapped = toStr(m.wrappedVK);
      if (!salt || !iter || !wrapped) return false;
      var rec = readCache() || emptyCache();
      rec.kdfSalt = salt;
      rec.kdfIter = iter;
      rec.wrappedVK = wrapped;
      return writeCache(rec);
    }

    function unlockMaterial() {
      var c = readCache();
      if (!c || !c.kdfSalt || !c.kdfIter || !c.wrappedVK) return null;
      return { kdfSalt: c.kdfSalt, kdfIter: c.kdfIter, wrappedVK: c.wrappedVK };
    }

    function clearCache() {
      try { set(CACHE_KEY, ''); } catch (e) { /* 存储不可用时忽略 */ }
    }

    // ---------- 离线队列 ----------

    function emptyQueue() {
      return { attempts: 0, nextAt: 0, seq: 0, items: [], unlocks: [], dropped: [] };
    }

    function readQueue() {
      var o = readJSON(QUEUE_KEY);
      var q = emptyQueue();
      if (!o) return q;
      q.attempts = toNum(o.attempts);
      q.nextAt = toNum(o.nextAt);
      q.seq = toNum(o.seq);
      q.items = pickList(o.items);
      if (isArray(o.unlocks)) {
        for (var i = 0; i < o.unlocks.length; i++) {
          var u = o.unlocks[i];
          if (!u || typeof u.id !== 'string' || !u.id) continue;
          q.unlocks.push({ id: u.id, at: toNum(u.at) });
        }
      }
      if (isArray(o.dropped)) {
        for (var j = 0; j < o.dropped.length; j++) {
          var d = o.dropped[j];
          if (!d || !isId(d.id)) continue;
          q.dropped.push({ id: d.id, code: toStr(d.code), at: toNum(d.at) });
        }
      }
      return q;
    }

    function writeQueue(q) {
      var out = {
        v: VERSION, attempts: q.attempts, nextAt: q.nextAt, seq: q.seq,
        items: q.items, unlocks: q.unlocks, dropped: q.dropped
      };
      return writeLimited(QUEUE_KEY, out, queueLimit);
    }

    // 队列里同一 id 只留最新一次（离线连续改两次不必上传中间版本）。
    function enqueueItem(payload) {
      var e = pickEntry(payload);
      if (!e || !e.cipher) return 'invalid';
      var q = readQueue();
      for (var i = 0; i < q.items.length; i++) {
        if (q.items[i].id === e.id) {
          q.items[i] = e;
          return writeQueue(q) ? 'ok' : 'full';
        }
      }
      if (q.items.length >= MAX_QUEUE_ITEMS) return 'full';
      q.items.push(e);
      return writeQueue(q) ? 'ok' : 'full';
    }

    // 记录一次离线解锁，联网后补传 POST /unlocks/offline。
    function enqueueUnlock(at) {
      var q = readQueue();
      q.seq += 1;
      var stamp = toNum(at) || now();
      q.unlocks.push({ id: 'u' + stamp + '-' + q.seq, at: stamp });
      while (q.unlocks.length > MAX_UNLOCKS) q.unlocks.shift();
      return writeQueue(q);
    }

    function takeItems(limit) {
      var q = readQueue();
      var n = toNum(limit) > 0 ? limit : q.items.length;
      return q.items.slice(0, n);
    }

    function removeItem(id) {
      var q = readQueue();
      var rest = [];
      for (var i = 0; i < q.items.length; i++) {
        if (q.items[i].id !== id) rest.push(q.items[i]);
      }
      q.items = rest;
      return writeQueue(q);
    }

    // 服务端已给出结论（冲突被覆盖/被拒绝）的条目：出队并留痕，避免无限重试。
    function dropItem(id, code) {
      var q = readQueue();
      var rest = [];
      for (var i = 0; i < q.items.length; i++) {
        if (q.items[i].id !== id) rest.push(q.items[i]);
      }
      q.items = rest;
      q.dropped.push({ id: id, code: toStr(code), at: now() });
      while (q.dropped.length > MAX_DROPPED) q.dropped.shift();
      return writeQueue(q);
    }

    function takeUnlocks(limit) {
      var q = readQueue();
      var n = toNum(limit) > 0 ? limit : q.unlocks.length;
      return q.unlocks.slice(0, n);
    }

    function removeUnlock(id) {
      var q = readQueue();
      var rest = [];
      for (var i = 0; i < q.unlocks.length; i++) {
        if (q.unlocks[i].id !== id) rest.push(q.unlocks[i]);
      }
      q.unlocks = rest;
      return writeQueue(q);
    }

    function dropped() {
      return readQueue().dropped;
    }

    function pending() {
      var q = readQueue();
      return { items: q.items.length, unlocks: q.unlocks.length };
    }

    function pendingCount() {
      var p = pending();
      return p.items + p.unlocks;
    }

    // ---------- 退避与重试节奏 ----------

    function backoff(attempts) {
      var n = toNum(attempts);
      if (n <= 0) return 0;
      var delay = BACKOFF_MIN;
      for (var i = 1; i < n && delay < BACKOFF_MAX; i++) delay *= 2;
      return delay > BACKOFF_MAX ? BACKOFF_MAX : delay;
    }

    function attempts() {
      return readQueue().attempts;
    }

    function nextRetryAt() {
      return readQueue().nextAt;
    }

    function noteFailure() {
      var q = readQueue();
      q.attempts += 1;
      q.nextAt = now() + backoff(q.attempts);
      writeQueue(q);
      return q.nextAt;
    }

    function noteSuccess() {
      var q = readQueue();
      q.attempts = 0;
      q.nextAt = 0;
      writeQueue(q);
    }

    // ---------- 离线主密码尝试限制 ----------

    function offlineGuard() {
      var o = readJSON(OFFLINE_KEY);
      if (!o) return { fails: 0, until: 0 };
      return { fails: toNum(o.fails), until: toNum(o.until) };
    }

    function writeGuard(fails, until) {
      try {
        set(OFFLINE_KEY, JSON.stringify({ v: VERSION, fails: fails, until: until }));
      } catch (e) { /* 存储不可用时忽略 */ }
    }

    function offlineLockedUntil() {
      var g = offlineGuard();
      return g.until > now() ? g.until : 0;
    }

    // 记一次离线解锁失败；连续失败达上限后锁 15 分钟。
    function noteOfflineFail() {
      var g = offlineGuard();
      var fails = g.fails + 1;
      var until = g.until;
      if (fails >= MAX_FAILS) {
        fails = 0;
        until = now() + FAIL_LOCK_MS;
      }
      writeGuard(fails, until);
      return { fails: fails, until: until };
    }

    function clearOfflineFail() {
      writeGuard(0, 0);
    }

    return {
      readCache: readCache,
      saveSnapshot: saveSnapshot,
      saveUnlockMaterial: saveUnlockMaterial,
      unlockMaterial: unlockMaterial,
      clearCache: clearCache,
      enqueueItem: enqueueItem,
      enqueueUnlock: enqueueUnlock,
      takeItems: takeItems,
      removeItem: removeItem,
      dropItem: dropItem,
      takeUnlocks: takeUnlocks,
      removeUnlock: removeUnlock,
      dropped: dropped,
      pending: pending,
      pendingCount: pendingCount,
      backoff: backoff,
      attempts: attempts,
      nextRetryAt: nextRetryAt,
      noteFailure: noteFailure,
      noteSuccess: noteSuccess,
      offlineLockedUntil: offlineLockedUntil,
      noteOfflineFail: noteOfflineFail,
      clearOfflineFail: clearOfflineFail
    };
  }

  var cache = {
    create: create,
    CACHE_KEY: CACHE_KEY,
    QUEUE_KEY: QUEUE_KEY,
    OFFLINE_KEY: OFFLINE_KEY,
    MAX_QUEUE_ITEMS: MAX_QUEUE_ITEMS,
    BACKOFF_MAX: BACKOFF_MAX,
    FAIL_MAX: MAX_FAILS
  };
  root.KDCache = cache;
  if (typeof module !== 'undefined' && module.exports) module.exports = cache;
})(typeof globalThis !== 'undefined' ? globalThis : this);


(function () {
  'use strict';

  var API_BASE = '__KD_PUBLIC_URL__';
  var VERSION = '__KD_VERSION__';
  // 内网版（DESIGN 17.3）：匹配所有网站、会话不过期、http 页面也自动填；
  // 与公网版二选一安装（同一浏览器只装一份）。值由服务端按下载请求注入 true / false。
  var LAN_MODE = __KD_LAN_MODE__;
  var DEVICE_KEY = 'keydock.device';
  // 本浏览器会话内共享的解锁状态（VK + 令牌）；浏览器关闭后由 kd_sess 判定作废。
  // 内网版用独立存储键，避免同一浏览器上两份脚本互相覆盖会话。
  var SESSION_KEY = LAN_MODE ? 'kd.lan.session' : 'kd.session';
  // 待保存凭据：提交后 60 秒内跨页面有效（DESIGN 6.2）。
  var PENDING_KEY = 'kd.pending';
  // 分步登录第一步的用户名：5 分钟内有效（DESIGN 6.3）。
  var STEP_KEY = 'kd.step';
  var PENDING_TTL = 600000;
  var STEP_TTL = 5 * 60 * 1000;
  // 请求超时 5 秒判离线（DESIGN 6.5 / PROJECT 8）。
  var REQUEST_TIMEOUT = 5000;

  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  var C = root.KDCrypto;
  var API = root.KDApi;
  var VAULT = root.KDVault;
  var CACHE = root.KDCache;
  var PSL = root.KDPsl;
  // 打包异常时静默退出，不影响任何网页。
  if (!C || !API || !VAULT || !CACHE || !PSL) return;

  var apiOrigin = '';
  try { apiOrigin = new URL(API_BASE).origin; } catch (e) { return; }
  // 管理后台自身的页面不注入脚本。
  if (location.origin === apiOrigin) return;

  var inFrame = false;
  try { inFrame = window.top !== window.self; } catch (e) { inFrame = true; }

  var apiToken = '';
  var api = null;
  var vault = null;
  var loading = null;
  var adopting = null;
  var syncing = null;
  var lastHref = location.href;
  var dialogOpen = false;
  // 最近一次网络请求是否成功；离线后按退避自动重试（DESIGN 6.5）。
  var online = true;
  var retryTimer = null;
  var cacheStore = null;
  var offlineHintShown = false;

  // ---------- 工具 ----------

  function hostname() {
    return String(location.hostname || '').toLowerCase();
  }

  function siteBase() {
    try { return PSL.baseDomain(hostname()); } catch (e) { return hostname(); }
  }

  // 站点键：主机 + 非默认端口（https 的 443、http 的 80 已被 URL 归一为空）。
  // 协议不参与匹配：同一 host:port 上的 http 与 https 视为同一站点；
  // 同一主机的不同端口（如 :20000 与 :5000）则互不相干。
  function keyOf(url) {
    var u;
    try { u = new URL(String(url || '')); } catch (e) { return ''; }
    var h = String(u.hostname || '').toLowerCase();
    if (!h) return '';
    return u.port ? h + ':' + u.port : h;
  }

  function siteKey() {
    return keyOf(location.href);
  }

  function isSecure() {
    // 内网版放宽：它只在家里（内网环境）使用，效率优先，http 站点一律自动填。
    if (LAN_MODE) return true;
    return window.isSecureContext === true;
  }

  // 取顶层页面的主域名；取不到返回空串（按跨主域处理，DESIGN 4.8）。
  function topBase() {
    var ref = '';
    try {
      var origins = location.ancestorOrigins;
      if (origins && origins.length) ref = origins[origins.length - 1];
    } catch (e) { ref = ''; }
    if (!ref) ref = document.referrer || '';
    if (!ref) return '';
    try { return PSL.baseDomain(new URL(ref).hostname.toLowerCase()); } catch (e) { return ''; }
  }

  // 允许自动填写的场景：HTTPS 顶层页；iframe 需与顶层同主域。
  function canAutoFillHere() {
    if (!isSecure()) return false;
    if (!inFrame) return true;
    var base = topBase();
    return !!base && base === siteBase();
  }

  function deviceId() {
    var id = GM_getValue(DEVICE_KEY, '');
    if (/^[A-Za-z0-9_-]{22,64}$/.test(id)) return id;
    id = C.b64encode(C.randomBytes(16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    GM_setValue(DEVICE_KEY, id);
    return id;
  }

  function deviceName() {
    var ua = navigator.userAgent || '';
    var browser = /Edg\//.test(ua) ? 'Edge'
      : (/Firefox\//.test(ua) ? 'Firefox' : (/Chrome\//.test(ua) ? 'Chrome' : '浏览器'));
    return 'Windows · ' + browser;
  }

  function gmGet(key) {
    try {
      var v = GM_getValue(key, '');
      return typeof v === 'string' ? v : '';
    } catch (e) { return ''; }
  }

  function gmSet(key, value) {
    try {
      GM_setValue(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  // 本地密文缓存与离线队列（userscript/cache.js）。
  function cache() {
    if (cacheStore) return cacheStore;
    cacheStore = CACHE.create({
      get: gmGet,
      set: gmSet,
      now: function () { return Date.now(); }
    });
    return cacheStore;
  }

  // ---------- GM 传输适配（普通 fetch 不能跨源，必须走 GM_xmlhttpRequest） ----------

  function gmFetch(input, init) {
    var requestUrl;
    try {
      requestUrl = new URL(String(input), location.href);
    } catch (e) {
      return Promise.reject(new Error('KeyDock: 非法接口地址'));
    }
    if (requestUrl.origin !== apiOrigin || requestUrl.pathname.indexOf('/api/v1/') !== 0) {
      return Promise.reject(new Error('KeyDock: 已阻止越界请求'));
    }

    return new Promise(function (resolve, reject) {
      var headers = {};
      var source = (init && init.headers) || {};
      Object.keys(source).forEach(function (k) { headers[k] = source[k]; });

      var request = GM_xmlhttpRequest({
        method: (init && init.method) || 'GET',
        url: requestUrl.href,
        headers: headers,
        data: init && init.body,
        timeout: 15000,
        anonymous: true,
        responseType: 'text',
        onload: function (res) {
          var text = typeof res.responseText === 'string' ? res.responseText : '';
          resolve({
            ok: res.status >= 200 && res.status < 300,
            status: res.status,
            statusText: res.statusText || '',
            text: function () { return Promise.resolve(text); },
            arrayBuffer: function () { return Promise.resolve(new TextEncoder().encode(text).buffer); }
          });
        },
        onerror: function () { reject(new Error('KeyDock: 网络错误')); },
        ontimeout: function () { reject(new Error('KeyDock: 请求超时')); },
        onabort: function () { reject(new Error('KeyDock: 请求已中止')); }
      });

      var signal = init && init.signal;
      if (signal && request && typeof request.abort === 'function') {
        if (signal.aborted) request.abort();
        else signal.addEventListener('abort', function () { request.abort(); }, { once: true });
      }
    });
  }

  // 带 cookie 的 /status：服务端据此下发/校验 kd_sess，用于判断「浏览器是否重开」。
  // 返回 'kept'（同一浏览器会话）、'new'（浏览器重开）或 'unknown'（请求失败，判定不了）。
  function gmStatus() {
    return new Promise(function (resolve) {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: API_BASE + '/api/v1/status',
          headers: {},
          timeout: 4000,
          anonymous: false,
          responseType: 'text',
          onload: function (res) {
            var data = null;
            try { data = JSON.parse(res.responseText || ''); } catch (e) { data = null; }
            var sess = data && typeof data.sess === 'string' ? data.sess : '';
            resolve(sess === 'kept' || sess === 'new' ? sess : 'unknown');
          },
          onerror: function () { resolve('unknown'); },
          ontimeout: function () { resolve('unknown'); },
          onabort: function () { resolve('unknown'); }
        });
      } catch (e) { resolve('unknown'); }
    });
  }

  // 内网版的吊销保险丝：服务端点「吊销内网会话」后 epoch +1，
  // 脚本发现本地会话记录的 epoch 不一致就丢弃会话，重新要求输入一次主密码。
  function lanEpoch() {
    return new Promise(function (resolve) {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: API_BASE + '/api/v1/lan/epoch',
          headers: {},
          timeout: 3000,
          anonymous: true,
          responseType: 'text',
          onload: function (res) {
            var data = null;
            try { data = JSON.parse(res.responseText || ''); } catch (e) { data = null; }
            resolve(data && typeof data.epoch === 'number' ? data.epoch : null);
          },
          onerror: function () { resolve(null); },
          ontimeout: function () { resolve(null); },
          onabort: function () { resolve(null); }
        });
      } catch (e) { resolve(null); }
    });
  }

  function ensureClients() {    if (vault) return;
    api = API.create({
      baseURL: API_BASE,
      deviceId: deviceId(),
      fetch: gmFetch,
      timeout: REQUEST_TIMEOUT,
      getToken: function () { return apiToken; },
      setToken: function (v) { apiToken = v || ''; },
      onUnauthorized: function () { dropToken(); }
    });
    vault = VAULT.create({
      api: api,
      crypto: C,
      // 推送因网络失败时把密文交给队列；联网后补传。
      offlineSink: function (payload) {
        var r = cache().enqueueItem(payload);
        if (r === 'ok') markOffline();
        return r;
      },
      // 登录成功后保存离线解锁材料（kdf 参数与 wrappedVK，都是密文/公开参数）。
      onUnlockMaterial: function (m) { cache().saveUnlockMaterial(m); }
    });
  }

  function lockLocal(why) {
    apiToken = '';
    if (vault) vault.lock();
    clearSession();
  }

  // 令牌失效：只丢本页令牌，保留共享会话，避免一个标签页把其他标签页一起踢下线。
  function dropToken() {
    apiToken = '';
  }

  // ---------- 本浏览器会话共享（DESIGN 4.5 方案 A） ----------

  // 共享会话的最长复用时间：超过即要求重新输入主密码（与 kd_sess 有效期一致）。
  var SESSION_MAX_AGE = 7 * 24 * 3600 * 1000;

  function readSession() {
    var raw = gmGet(SESSION_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return null; }
    if (!o || o.v !== 1) return null;
    // 令牌可以为空：离线解锁只共享 VK，联网后由任一标签页补登录。
    if (typeof o.token !== 'string' || typeof o.vk !== 'string' || !o.vk) return null;
    return o;
  }

  function clearSession() {
    gmSet(SESSION_KEY, '');
  }

  // 解锁成功后暂存 VK 与令牌；同时请求一次 status 让服务端下发 kd_sess。
  async function saveSession() {
    if (!vault || vault.state !== 'unlocked') return;
    var vk = '';
    try { vk = vault.exportVK(); } catch (e) { vk = ''; }
    if (!vk) return;
    var epoch = LAN_MODE ? await lanEpoch() : null;
    gmSet(SESSION_KEY, JSON.stringify({
      v: 1, token: api.getToken(), vk: vk, at: Date.now(), e: epoch
    }));
    // 内网版不做 kd_sess 校验：http 页面下 Secure cookie 本就存不住。
    if (LAN_MODE) return;
    // 无令牌（离线解锁）时不必请求 status：等联网补登录后再下发 kd_sess。
    if (api.getToken()) await gmStatus();
  }

  // 复用同浏览器会话的解锁状态：先用本地密文快照立即可用，会话校验与同步都放后台。
  var bgSyncing = null;

  async function adoptSession() {
    var sess = readSession();
    if (!sess) return false;
    var hadCache = false;
    try { hadCache = !!cache().readCache(); } catch (e) { hadCache = false; }
    // 离线会话（无令牌）且没有本地快照：无从恢复，按未解锁处理。
    if (!sess.token && !hadCache) return false;
    // 内网版先核对吊销 epoch：服务端点过「吊销内网会话」就丢弃本地会话，
    // 重新要求输入一次主密码。取不到（断网）时按本地会话继续，不误判。
    if (LAN_MODE && sess.token) {
      var ep = await lanEpoch();
      if (ep !== null && sess.e !== ep) { clearSession(); return false; }
    }
    try {
      api.setToken(sess.token);
      vault.resumeVK(sess.vk);
    } catch (e) {
      lockLocal();
      return false;
    }

    // 离线会话（无令牌）：只共享了 VK，直接用本地快照；不请求 status，
    // 否则服务端会判成 new 而把会话清掉。
    if (!sess.token) {
      await hydrateFromCache();
      markOffline();
      return true;
    }

    // 本地先行：有密文快照就立刻解密装进内存，远端再慢也不干等。
    if (hadCache) {
      await hydrateFromCache();
      if (!bgSyncing) bgSyncing = verifyAndSync();
      return true;
    }

    // 没有本地快照（首次或清过缓存）：只能先问服务端再拉一次。
    if (!LAN_MODE) {
      var st = await gmStatus();
      // 浏览器重启判定以「本地会话时间」为准：cookie 被跨站策略拦截时（Edge 默认可能拦
      // 第三方 cookie），服务端会一直返回 new，若照旧清理会让每个标签页都要求重输主密码。
      var age = Date.now() - (sess.at || 0);
      if (st === 'new' && age > SESSION_MAX_AGE) { clearSession(); return false; }
      if (st === 'unknown') { markOffline(); return true; }
    }
    try {
      await vault.sync();
      saveCacheSnapshot();
      markOnline();
      return true;
    } catch (e) {
      if (e && e.code === 'NETWORK') { markOffline(); return true; }
      lockLocal();
      return false;
    }
  }

  // 后台校验会话并同步：失败只影响数据新鲜度，不影响本次填写。
  async function verifyAndSync() {
    try {
      // 内网版跳过 /status：http 页面下 kd_sess 存不住，判成 new 会误清会话。
      if (!LAN_MODE) {
        var st = await gmStatus();
        if (st === 'new') { clearSession(); return; }   // cookie 丢失：下次再走完整解锁
        if (st === 'unknown') { markOffline(); return; }
      }
      await vault.sync();
      saveCacheSnapshot();
      markOnline();
      refreshUi();
      // 同步拿到新数据时，如果密码框还空着就补填一次（不覆盖用户已输入的内容）。
      var f = findLoginForm();
      if (f && !String(f.password.value || '').length) autoFill();
    } catch (e) {
      if (e && e.code === 'NETWORK') { markOffline(); return; }
      // 令牌失效不再清全局会话：其他标签页可能还在正常使用。
      if (e && (e.code === 'UNAUTHORIZED' || e.code === 'AUTH_FAILED')) dropToken();
    } finally {
      bgSyncing = null;
    }
  }

  // 用本地密文快照填充内存（只在离线时用；主密码不参与）。
  async function hydrateFromCache() {
    if (!vault || vault.state !== 'unlocked') return;
    try {
      var snap = cache().readCache();
      if (!snap) return;
      await vault.hydrate(snap);
    } catch (e) { /* 忽略：缓存损坏时保持空，等联网重拉 */ }
  }

  // ---------- 在线状态、离线队列与重试（DESIGN 6.5 / PROJECT 8） ----------

  // 把内存里的密文快照写入本地缓存，供离线解锁与填写使用。
  function saveCacheSnapshot() {
    if (!vault || vault.state !== 'unlocked') return;
    try { cache().saveSnapshot(vault.snapshot()); } catch (e) { /* 忽略：缓存写失败不影响在线使用 */ }
  }

  function markOnline() {
    online = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  }

  function markOffline() {
    online = false;
    scheduleRetry();
  }

  // 离线后按退避重试：60 秒起翻倍，最长 10 分钟；标签切到前台也会立即重试。
  function scheduleRetry() {
    if (retryTimer) return;
    if (!vault || vault.state !== 'unlocked') return;
    var delay = cache().backoff(cache().attempts());
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (document.hidden) return;
      syncNow();
    }, delay > 0 ? delay : 60000);
  }

  // 补传队列：先补离线解锁记录，再推账号密文；冲突按服务端 updated_at 处理。
  async function flushQueue() {
    if (!vault || vault.state !== 'unlocked') return;
    var unlocks = cache().takeUnlocks(100);
    if (unlocks.length) {
      try {
        await api.call('POST', '/unlocks/offline', {
          items: unlocks.map(function (u) { return { at: u.at }; })
        });
        unlocks.forEach(function (u) { cache().removeUnlock(u.id); });
      } catch (e) {
        if (e && e.code === 'NETWORK') throw e;
        // 服务端拒绝（如时间越界）就丢弃，避免永远卡在队列里。
        unlocks.forEach(function (u) { cache().removeUnlock(u.id); });
      }
    }
    for (var round = 0; round < 40; round++) {
      var batch = cache().takeItems(50);
      if (!batch.length) return;
      var results = await vault.pushQueued(batch);
      var down = false;
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (r.status === 'ok') cache().removeItem(r.id);
        else if (r.status === 'retry') down = true;
        else cache().dropItem(r.id, r.code || r.status);   // superseded / rejected
      }
      if (down) {
        var err = new Error('KeyDock: 网络中断');
        err.code = 'NETWORK';
        throw err;
      }
    }
  }

  // 一次完整同步：先推队列再拉增量，成功后刷新本地密文缓存。
  function syncNow() {
    if (!vault || vault.state !== 'unlocked') return Promise.resolve(false);
    if (syncing) return syncing;
    syncing = (async function () {
      try {
        // 离线解锁后没有令牌：只探测 NAS 是否恢复。补传需要用户重新输入主密码，
        // 因为令牌与 AuthKey 都不落盘（DESIGN 4.5 方案 A）。
        if (!api.getToken()) {
          try {
            await api.call('GET', '/status', null, { auth: false });
            markOnline();
            cache().noteSuccess();
            var left = cache().pendingCount();
            if (left > 0 && !offlineHintShown) {
              offlineHintShown = true;
              uiToast('已连上 NAS，有离线改动待补传');
            }
          } catch (e) {
            cache().noteFailure();
            markOffline();
          }
          return false;
        }
        await flushQueue();
        await vault.sync();
        saveCacheSnapshot();
        cache().noteSuccess();
        markOnline();
        return true;
      } catch (e) {
        if (e && e.code === 'NETWORK') {
          cache().noteFailure();
          markOffline();
        }
        return false;
      } finally {
        syncing = null;
      }
    })();
    return syncing;
  }

  // ---------- 界面（closed Shadow DOM，隔离页面样式） ----------
  // 顶部细条 + 灵动岛（悬停菜单 / 保存提示 / 未解锁输入 / 结果提示）+ 输入框内小钥匙 + Edge 风格账号下拉。
  // 交互与动效基准：prototype/userscript-ui；closed shadow root，页面脚本读不到其中内容。

  var UI_HOST_ID = 'keydock-ui-host';
  var HIDE_MS = 1200;      // 悬停展开的菜单：鼠标移出后收回
  var NEED_MS = 12000;     // 需要操作（保存提示、未解锁输入）：无操作上限
  var TOAST_MS = 1200;     // 纯结果提示

  var UI_CSS = [
    ':host{all:initial}',
    ':host{--text:#1f2328;--muted:#6b7280;--faint:#9aa1a9;--line:#e4e7eb;--line-strong:#cbd5e1;',
    '--accent:#0f766e;--accent-fg:#ffffff;--hover:rgba(127,127,127,.14);--panel:#ffffff;',
    '--glass:rgba(255,255,255,.82);--glass-line:rgba(255,255,255,.72);',
    '--glass-shadow:0 18px 40px rgba(15,23,42,.20),0 2px 10px rgba(15,23,42,.10);',
    '--shadow-fly:0 10px 30px rgba(15,23,42,.14),0 2px 6px rgba(15,23,42,.08)}',
    '@media (prefers-color-scheme:dark){:host{--text:#e8eaed;--muted:#9aa0a6;--faint:#7b8288;',
    '--line:#262b30;--line-strong:#3a4047;--hover:rgba(255,255,255,.10);--panel:#171a1d;',
    '--glass:rgba(28,31,34,.80);--glass-line:rgba(255,255,255,.10);',
    '--glass-shadow:0 20px 44px rgba(0,0,0,.55),0 2px 10px rgba(0,0,0,.35);',
    '--shadow-fly:0 12px 32px rgba(0,0,0,.55),0 2px 8px rgba(0,0,0,.40)}}',
    'button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;margin:0}',
    'input{font:inherit;margin:0}',
    '.bar{position:fixed;top:0;left:50%;width:80px;height:6px;padding:0;border:0;',
    'border-radius:0 0 8px 8px;',
    'background:linear-gradient(180deg,rgba(15,118,110,.78),rgba(15,118,110,.42));',
    'box-shadow:0 2px 6px rgba(15,23,42,.16);z-index:2147483647;',
    'transform:translateX(-50%) scale(1);',
    'transition:height .18s ease,background .22s ease,opacity .22s ease .14s,',
    'transform .3s cubic-bezier(.22,1,.36,1) .1s}',
    '.bar:hover,.bar:focus-visible{height:8px;outline:none}',
    '.bar.is-locked{background:linear-gradient(180deg,rgba(154,161,169,.62),rgba(154,161,169,.32))}',
    '.bar.bar-dim{opacity:0;transform:translateX(-50%) scale(.4);pointer-events:none;',
    'transition:opacity .12s ease 0s,transform .16s ease 0s}',
    '.bar[hidden]{display:none}',
    // 有未处理的保存提示时，细条右端留一个小圆点，提示可以再次展开。
    '.bar.has-pending::after{content:"";position:absolute;right:6px;top:50%;width:4px;height:4px;',
    'border-radius:50%;background:#fff;transform:translateY(-50%);opacity:.9}',
    // 发现脚本新版本时，细条右端留一个青色圆点（与待保存的白色圆点区分）。
    '.bar.has-update::after{content:"";position:absolute;right:6px;top:50%;width:5px;height:5px;',
    'border-radius:50%;background:#4fd1c5;box-shadow:0 0 6px rgba(79,209,197,.9);transform:translateY(-50%)}',
    '.island.has-update .island-title{font-weight:600}',
    // 独立更新浮条：常驻右下角，不自动消失，只有点「立即更新」或「稍后」才隐藏。
    '.updbar{position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;flex-direction:column;',
    'gap:8px;max-width:280px;padding:10px 12px;border-radius:12px;background:var(--glass);',
    'border:1px solid var(--glass-line);box-shadow:var(--glass-shadow);color:var(--text);',
    'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    '-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%)}',
    '.updbar[hidden]{display:none}',
    '.updbar-title{font-size:12px;font-weight:600;line-height:1.35}',
    '.updbar-sub{font-size:11px;color:var(--muted);line-height:1.35}',
    '.updbar-actions{display:flex;gap:6px}',
    '.updbar-btn{height:24px;padding:0 10px;border-radius:8px;background:var(--accent);color:var(--accent-fg);',
    'font-size:11px;font-weight:600}',
    '.updbar-btn:hover{filter:brightness(1.08)}',
    '.updbar-later{height:24px;padding:0 8px;border-radius:8px;font-size:11px;color:var(--muted)}',
    '.updbar-later:hover{background:var(--hover);color:var(--text)}',
    '.island{position:fixed;top:0;left:50%;z-index:2147483646;display:flex;flex-direction:column;',
    'width:264px;max-width:calc(100vw - 24px);padding:3px 5px 3px 7px;border-radius:16px;',
    'background:var(--glass);border:1px solid var(--glass-line);box-shadow:var(--glass-shadow);',
    '-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%);',
    'color:var(--text);',
    'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    'transform:translate(-50%,-6px) scale(.86);transform-origin:top center;',
    'opacity:0;pointer-events:none;',
    'transition:transform .44s cubic-bezier(.22,1,.36,1),opacity .20s ease .06s,',
    'width .34s cubic-bezier(.22,1,.36,1),padding .34s cubic-bezier(.22,1,.36,1)}',
    '.island.show{transform:translate(-50%,0) scale(1);opacity:1;pointer-events:auto}',
    '.island-main{display:flex;align-items:center;gap:7px}',
    '.island.expanded{width:232px}',
    '.island.expanded .island-quick{display:flex}',
    '.island.expanded .island-text{display:none}',
    '.island.save{width:264px}',
    '.island.locked{width:292px}',
    '.island.toast,.island.busy{width:auto;min-width:150px;max-width:264px;padding-left:8px}',
    '.site-badge{width:24px;height:24px;border-radius:7px;flex:none;display:grid;place-items:center;',
    'background:linear-gradient(145deg,#14b8a6,#0f766e);color:#ffffff;font-weight:700;font-size:11px;',
    'box-shadow:inset 0 1px 0 rgba(255,255,255,.35);',
    'transition:width .26s ease,height .26s ease,border-radius .26s ease,font-size .26s ease}',
    '.island.toast .site-badge,.island.busy .site-badge{width:20px;height:20px;border-radius:6px;',
    'font-size:10px}',
    '.island-text{display:flex;flex-direction:column;min-width:0;flex:1}',
    '.island-title{font-size:12px;font-weight:600;line-height:1.25;white-space:normal}',
    '.island-sub{font-size:10px;color:var(--muted);line-height:1.2;overflow:hidden;',
    'text-overflow:ellipsis;white-space:nowrap}',
    '.island-sub:empty{display:none}',
    '.check{display:none;place-items:center;width:16px;height:16px;color:var(--accent);flex:none}',
    '.island.toast .check{display:grid}',
    '.check svg{width:15px;height:15px;stroke:currentColor;stroke-width:2;fill:none;',
    'stroke-linecap:round;stroke-linejoin:round}',
    '.island-actions{display:flex;align-items:center;gap:4px;flex:none}',
    '.island-quick{display:none;align-items:center;gap:2px}',
    '.txt{border:0;background:transparent;color:var(--muted);font-size:11px;padding:2px 4px;',
    'border-radius:6px}',
    '.txt:hover{color:var(--text);background:var(--hover)}',
    '.dot{color:var(--faint);font-size:11px}',
    '.pill{height:22px;padding:0 10px;border-radius:11px;background:var(--accent);',
    'color:var(--accent-fg);font-size:11px;font-weight:600;transition:filter .16s ease}',
    '.pill:hover{filter:brightness(1.08)}',
    '.island.toast .island-actions,.island.toast .island-more,',
    '.island.busy .island-actions,.island.busy .island-more{display:none}',
    '.round{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;',
    'color:var(--muted)}',
    '.round:hover{background:var(--hover);color:var(--text)}',
    '.round svg{width:10px;height:10px;stroke:currentColor;stroke-width:1.6;fill:none;',
    'stroke-linecap:round}',
    '.island-more{display:flex;align-items:center;justify-content:center;gap:4px;font-size:10px;',
    'color:var(--muted);max-height:0;opacity:0;overflow:hidden;',
    'transition:max-height .26s cubic-bezier(.22,1,.36,1),opacity .18s ease,margin-top .26s ease}',
    '.island:hover .island-more,.island:focus-within .island-more{max-height:20px;opacity:1;',
    'margin-top:3px}',
    '.island-more[hidden]{display:none}',
    '.island-more .txt{font-size:10px;padding:1px 3px;border-radius:5px}',
    '.island-lock{display:none;align-items:center;gap:6px;flex:1;min-width:0}',
    '.island.locked .island-lock{display:flex}',
    '.island.locked .island-text{display:none}',
    '.island.locked .island-main{gap:6px}',
    '.island-lock input{flex:1;min-width:0;height:24px;padding:0 8px;font-size:11px;',
    'border:1px solid var(--line-strong);border-radius:8px;background:rgba(127,127,127,.10);',
    'color:var(--text);outline:none}',
    '.island-lock input:focus{border-color:var(--accent);box-shadow:0 0 0 2px rgba(15,118,110,.14)}',
    '.island-lock .pill{height:24px;border-radius:8px;padding:0 9px;flex:none}',
    '.key{position:fixed;z-index:2147483645;width:26px;height:26px;border-radius:50%;display:grid;',
    'place-items:center;color:var(--accent);filter:drop-shadow(0 1px 1px rgba(0,0,0,.18));',
    'transition:background .16s ease,color .16s ease,opacity .16s ease}',
    '.key:hover{background:rgba(127,127,127,.18)}',
    '.key svg{width:16px;height:16px;fill:currentColor;display:block}',
    '.key.is-locked{color:var(--faint);opacity:.75}',
    '.key.is-locked:hover{color:var(--muted);opacity:1}',
    '.key[hidden]{display:none}',
    '.fly{position:fixed;z-index:2147483647;margin:0;inset:auto;min-width:240px;overflow:auto;padding:6px;',
    'background:var(--panel);border:1px solid var(--line);border-radius:12px;',
    'box-shadow:var(--shadow-fly);color:var(--text);',
    'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    'opacity:0;transform:translateY(-6px) scale(.985);transform-origin:top center;',
    'pointer-events:none;transition:opacity .16s ease,transform .18s cubic-bezier(.22,1,.36,1)}',
    '.fly.open{opacity:1;transform:none;pointer-events:auto}',
    '.fly[hidden]{display:none}',
    '.fly-head{padding:6px 10px 8px;font-size:11px;color:var(--faint)}',
    '.fly-row{display:flex;align-items:center;gap:10px;width:100%;padding:7px 8px;',
    'border-radius:8px;color:var(--text);text-align:left}',
    '.fly-row:hover,.fly-row:focus-visible,.fly-row.active{background:var(--hover);outline:none}',
    '.av{width:28px;height:28px;border-radius:50%;flex:none;display:grid;place-items:center;',
    'background:linear-gradient(145deg,#2dd4bf,#0f766e);color:#ffffff;font-size:12px;font-weight:600}',
    '.row-text{display:flex;flex-direction:column;min-width:0;flex:1}',
    '.row-u{font-size:13px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;',
    'white-space:nowrap}',
    '.row-s{font-size:11px;color:var(--faint);line-height:1.35;overflow:hidden;',
    'text-overflow:ellipsis;white-space:nowrap}',
    '.row-mark{color:var(--faint);opacity:0;transition:opacity .14s ease}',
    '.row-mark svg{width:15px;height:15px;fill:currentColor}',
    '.fly-row:hover .row-mark{opacity:.8}',
    '@media (prefers-reduced-motion:reduce){.island,.fly,.bar,.site-badge{transition:none}}',
    '@media (max-width:440px){.island,.island.locked{width:calc(100vw - 20px)}}'
  ].join('');

  var KEY_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.6 2.6a5 5 0 0 0-4.9 6.1L2.8 13.6a1 1 0 0 0 0 1.4l2.2 2.2a1 1 0 0 0 1.4 0l.9-.9.9.9a1 1 0 0 0 1.4 0l.7-.7a1 1 0 0 0 0-1.4l-.9-.9 1-1a5 5 0 1 0 2.2-10.6Zm1.6 3.6a1.6 1.6 0 1 1-2.3 0 1.6 1.6 0 0 1 2.3 0Z"/></svg>';

  var ui = null;
  var uiState = 'hidden';
  var uiEntry = null;           // 最近一次识别到的登录表单
  var uiHideTimer = null;
  var uiPromptDone = null;      // 未解锁输入的 Promise 完成函数
  var uiLockHover = false;      // 未解锁行：悬停展开（1.2 秒）还是点击打开（12 秒）
  var uiSaveRec = null;         // 待保存的凭据
  var uiSaveExisting = null;    // 同用户名已存在的条目
  var uiSaveHold = false;       // 保存提示已收回但仍保留记录，可从细条召回
  var uiSaveStay = NEED_MS;     // 保存提示停留时长：默认 12 秒，登录成功后 30 秒
  var uiFlyActive = -1;
  var uiFlyRows = [];
  var flyTopOpen = false;       // 下拉是否已进入浏览器 Top Layer
  var flyPopoverBroken = false; // showPopover 不可用或失败时回退到 z-index

  function mk(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  function badgeChar(name) {
    var s = String(name || '').replace(/^www\./i, '');
    return s ? s.charAt(0).toUpperCase() : '钥';
  }

  function ensureUi() {
    if (ui && ui.host && ui.host.parentNode) return ui;

    var host = document.createElement('div');
    host.id = UI_HOST_ID;
    var sh = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = UI_CSS;
    sh.appendChild(style);

    var bar = mk('button', 'bar');
    bar.type = 'button';
    bar.title = '密钥坞';
    bar.setAttribute('aria-label', '密钥坞');
    bar.setAttribute('aria-expanded', 'false');

    var island = mk('div', 'island');
    island.setAttribute('role', 'status');
    island.setAttribute('aria-live', 'polite');
    var main = mk('div', 'island-main');
    var badge = mk('span', 'site-badge', '钥');
    var check = mk('span', 'check');
    check.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>';
    var text = mk('span', 'island-text');
    var title = mk('span', 'island-title', '');
    var sub = mk('span', 'island-sub', '');
    text.appendChild(title);
    text.appendChild(sub);

    var lockRow = mk('span', 'island-lock');
    var mp = document.createElement('input');
    mp.type = 'password';
    mp.placeholder = '主密码';
    mp.setAttribute('autocomplete', 'off');
    mp.setAttribute('aria-label', '主密码');
    var unlockBtn = mk('button', 'pill', '解锁');
    unlockBtn.type = 'button';
    lockRow.appendChild(mp);
    lockRow.appendChild(unlockBtn);

    var actions = mk('span', 'island-actions');
    var quick = mk('span', 'island-quick');
    var lockBtn = mk('button', 'txt', '锁定');
    lockBtn.type = 'button';
    var syncBtn = mk('button', 'txt', '同步');
    syncBtn.type = 'button';
    quick.appendChild(lockBtn);
    quick.appendChild(mk('span', 'dot', '·'));
    quick.appendChild(syncBtn);
    var saveBtn = mk('button', 'pill', '保存');
    saveBtn.type = 'button';
    var closeBtn = mk('button', 'round');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    actions.appendChild(quick);
    actions.appendChild(saveBtn);
    actions.appendChild(closeBtn);

    main.appendChild(badge);
    main.appendChild(check);
    main.appendChild(text);
    main.appendChild(lockRow);
    main.appendChild(actions);
    island.appendChild(main);

    var more = mk('div', 'island-more');
    var laterBtn = mk('button', 'txt', '不保存');
    laterBtn.type = 'button';
    var neverBtn = mk('button', 'txt', '此网站永不保存');
    neverBtn.type = 'button';
    more.appendChild(laterBtn);
    more.appendChild(mk('span', 'dot', '·'));
    more.appendChild(neverBtn);
    island.appendChild(more);

    var key = mk('button', 'key');
    key.type = 'button';
    key.title = '用密钥坞填写';
    key.setAttribute('aria-label', '用密钥坞填写');
    key.setAttribute('aria-haspopup', 'listbox');
    key.setAttribute('aria-expanded', 'false');
    key.innerHTML = KEY_SVG;

    var fly = mk('div', 'fly');
    fly.setAttribute('role', 'listbox');
    fly.setAttribute('aria-label', '选择账号');
    fly.hidden = true;

    // 独立更新浮条：不依赖登录框，任何页面发现新版本都能常驻显示。
    var updbar = mk('div', 'updbar');
    updbar.setAttribute('role', 'status');
    updbar.hidden = true;
    var updText = mk('div', 'updbar-title', '');
    var updSub = mk('div', 'updbar-sub', '');
    var updActions = mk('div', 'updbar-actions');
    var updGo = mk('button', 'updbar-btn', '立即更新');
    updGo.type = 'button';
    var updLater = mk('button', 'updbar-later', '稍后');
    updLater.type = 'button';
    updActions.appendChild(updGo);
    updActions.appendChild(updLater);
    updbar.appendChild(updText);
    updbar.appendChild(updSub);
    updbar.appendChild(updActions);

    sh.appendChild(bar);
    sh.appendChild(island);
    sh.appendChild(key);
    sh.appendChild(fly);
    sh.appendChild(updbar);
    (document.body || document.documentElement).appendChild(host);

    ui = {
      host: host, sh: sh, bar: bar, island: island, badge: badge, check: check,
      title: title, sub: sub, lockRow: lockRow, mp: mp, unlockBtn: unlockBtn,
      quick: quick, lockBtn: lockBtn, syncBtn: syncBtn, saveBtn: saveBtn,
      closeBtn: closeBtn, more: more, laterBtn: laterBtn, neverBtn: neverBtn,
      key: key, fly: fly, updbar: updbar, updText: updText, updSub: updSub,
      updGo: updGo, updLater: updLater
    };
    bindUi();
    // UI 创建时按当前状态渲染一次：版本自检可能早于 UI 创建完成，
    // 不补这一次的话细条角标会漏掉，直到用户下次交互才出现。
    refreshUi();
    return ui;
  }

  function bindUi() {
    if (!ui) return;
    ui.bar.addEventListener('mouseenter', expandIsland);
    ui.bar.addEventListener('focus', expandIsland);
    ui.bar.addEventListener('click', expandIsland);
    ui.bar.addEventListener('mouseleave', scheduleHoverHide);
    ui.bar.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expandIsland(); }
    });
    ui.island.addEventListener('mouseenter', holdIsland);
    ui.island.addEventListener('mouseleave', scheduleIslandHide);
    // 展开状态下点岛身直接打开更新页（岛内按钮各自处理点击，不拦截）。
    ui.island.addEventListener('click', function (e) {
      if (!latestVersion || uiState !== 'expanded') return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      openUpdate();
    });
    ui.key.addEventListener('click', onKeyClick);
    ui.updGo.addEventListener('click', function () { openUpdate(); });
    ui.updLater.addEventListener('click', function () {
      if (latestVersion) {
        try { gmSet(UPDATE_SKIP_KEY, latestVersion); } catch (e) { /* 忽略 */ }
      }
      ui.updbar.hidden = true;
    });
    ui.mp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitUnlock(); }
    });
    ui.unlockBtn.addEventListener('click', submitUnlock);
    ui.lockBtn.addEventListener('click', function () {
      lockLocal();
      uiHide();
      refreshUi();
    });
    ui.syncBtn.addEventListener('click', syncFromUi);
    // 点下拉标题/空白区域也收起（账号行自身处理点击），避免面板卡住底下的按钮。
    ui.fly.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.fly-row')) return;
      closeFly();
    });
    ui.saveBtn.addEventListener('click', doSave);
    ui.closeBtn.addEventListener('click', function () {
      clearPending();                 // 用户主动关闭 = 放弃这次保存，避免每次加载反复弹
      uiSaveRec = null;
      uiSaveExisting = null;
      uiSaveHold = false;
      uiSetState('hidden');
      refreshUi();
    });
    ui.laterBtn.addEventListener('click', doLater);
    ui.neverBtn.addEventListener('click', doNeverSave);
  }

  function uiClearTimers() {
    if (uiHideTimer) { clearTimeout(uiHideTimer); uiHideTimer = null; }
  }

  function uiSetState(next) {
    uiState = next;
    if (!ui) return;
    var open = next !== 'hidden';
    ui.island.classList.toggle('show', open);
    ui.island.classList.toggle('expanded', next === 'expanded');
    ui.island.classList.toggle('locked', next === 'locked');
    ui.island.classList.toggle('save', next === 'save');
    ui.island.classList.toggle('toast', next === 'toast');
    ui.island.classList.toggle('busy', next === 'busy');
    ui.bar.classList.toggle('bar-dim', open);
    ui.bar.setAttribute('aria-expanded', open ? 'true' : 'false');
    ui.saveBtn.hidden = next !== 'save';
    ui.closeBtn.hidden = next !== 'save';
    ui.more.hidden = next !== 'save';
  }

  function uiHide() {
    uiClearTimers();
    if (ui) {
      if (ui.fly && !ui.fly.hidden) closeFly();
      uiSetState('hidden');
    }
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    if (uiPromptDone) finishUnlock(false, null);
  }

  // 结果提示：1.2 秒后自动消失（含「已同步」「已保存」）。
  function uiToast(text) {
    ensureUi();
    uiClearTimers();
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    ui.badge.textContent = '钥';
    ui.title.textContent = text;
    ui.sub.textContent = '';
    uiSetState('toast');
    uiHideTimer = setTimeout(function () { uiHideTimer = null; uiHide(); }, TOAST_MS);
    refreshUi();
  }

  // 进行中提示：不自动消失，由调用方在结束后切走。
  function uiBusy(text) {
    ensureUi();
    uiClearTimers();
    ui.badge.textContent = '钥';
    ui.title.textContent = text;
    ui.sub.textContent = '';
    uiSetState('busy');
  }

  function scheduleNeedHide() {
    if (uiHideTimer) clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(function () { uiHideTimer = null; uiHide(); }, NEED_MS);
  }

  function holdIsland() {
    if (uiHideTimer) { clearTimeout(uiHideTimer); uiHideTimer = null; }
  }

  // 悬停展开的菜单：鼠标移出 1.2 秒后收回。
  function scheduleHoverHide() {
    if (uiState !== 'expanded' && !(uiState === 'locked' && uiLockHover)) return;
    if (uiHideTimer) clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(function () { uiHideTimer = null; uiHide(); }, HIDE_MS);
  }

  function scheduleIslandHide() {
    if (uiState === 'expanded' || (uiState === 'locked' && uiLockHover)) scheduleHoverHide();
    else if (uiState === 'save') scheduleSaveHide();
    else if (uiState === 'locked') scheduleNeedHide();
  }

  function scheduleSaveHide() {
    if (uiHideTimer) clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(function () { uiHideTimer = null; hideSaveKeep(); }, uiSaveStay);
  }

  // 保存提示到时收回：记录不丢，细条上留待处理圆点，随时可以再展开。
  function hideSaveKeep() {
    uiClearTimers();
    if (ui) uiSetState('hidden');
    uiSaveHold = !!uiSaveRec;
    refreshUi();
  }

  // 从细条或小钥匙召回保存提示。
  function restoreSave() {
    var snap = uiSaveRec;
    if (!snap) return;
    uiSaveHold = false;
    uiSaveRec = null;
    uiSaveExisting = null;
    promptSave(snap, 30000);
  }

  function expandIsland() {
    ensureUi();
    if (uiSaveHold && uiSaveRec) { restoreSave(); return; }   // 有待处理的保存，优先召回
    if (uiState === 'save' || uiState === 'busy') return;    // 保存提示与进行中提示优先
    if (!unlockState()) { unlockFromIsland(false); return; }
    uiClearTimers();
    ui.title.textContent = '';
    ui.sub.textContent = '';
    // 发现新版本时，无论当前站点有没有账号，展开岛都能看到入口并点击更新。
    if (latestVersion) {
      ui.title.textContent = '有新版本 v' + latestVersion;
      ui.sub.textContent = '点这里更新脚本';
    }
    uiSetState('expanded');
  }

  // 岛内输入主密码 → 解锁；输对提示「已解锁」，输错由 ensureData 提示「主密码错误」。
  function unlockFromIsland(keepLong) {
    showUnlockRow(keepLong).then(function (pw) {
      if (!pw) return;
      ensureData(pw).then(function (ok) {
        if (!ok) return;
        autoFill();
      });
    });
  }

  function unlockState() {
    return !!(vault && vault.state === 'unlocked');
  }

  function accountCount() {
    try { return matchingItems().length; } catch (e) { return 0; }
  }

  // 细条与小钥匙：青色＝可用，灰色＝未解锁，无账号且已解锁时都隐藏（有未处理保存时例外）。
  function refreshUi() {
    if (!ui) return;
    var unlocked = unlockState();
    var pending = uiSaveHold && !!uiSaveRec;
    var hide = !uiEntry || (unlocked && accountCount() === 0);
    if (pending) hide = false;               // 待处理的保存要留一个入口
    if (latestVersion && uiEntry) hide = false;   // 有新版本时也留入口，否则单账号站点点不到
    ui.bar.hidden = hide;
    ui.key.hidden = hide;
    ui.bar.classList.toggle('has-pending', pending);
    ui.bar.classList.toggle('has-update', !!latestVersion);
    if (ui.island) ui.island.classList.toggle('has-update', !!latestVersion);
    if (latestVersion) ui.bar.title = '密钥坞 · 有新版本 v' + latestVersion;
    ui.bar.classList.toggle('is-locked', !unlocked);
    ui.key.classList.toggle('is-locked', !unlocked);
    var label = unlocked ? '用密钥坞填写' : '未解锁，点击输入主密码';
    ui.key.title = label;
    ui.key.setAttribute('aria-label', label);
    if (hide && uiState === 'expanded') uiSetState('hidden');
  }

  function setEntry(fields) {
    if (!fields || !fields.password) {
      uiEntry = null;
      refreshUi();
      return;
    }
    ensureUi();
    uiEntry = fields;
    refreshUi();
    repositionKey();
  }

  function repositionKey() {
    if (!ui || !ui.key || !uiEntry) return;
    var el = uiEntry.password;
    if (!el || !el.isConnected) { uiEntry = null; refreshUi(); watchForLoginForm(); return; }
    var rect = el.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 16) { ui.key.style.display = 'none'; return; }
    var size = 26;
    var top = rect.top + (rect.height - size) / 2;
    var left = rect.right - size - 6;
    if (left < rect.left) left = rect.left + 4;
    top = Math.max(2, Math.min(window.innerHeight - size - 2, top));
    left = Math.max(2, Math.min(window.innerWidth - size - 2, left));
    ui.key.style.top = Math.round(top) + 'px';
    ui.key.style.left = Math.round(left) + 'px';
    ui.key.style.display = '';
  }

  // ---------- 未解锁：岛内一行输入主密码 ----------

  function finishUnlock(ok, password) {
    var done = uiPromptDone;
    uiPromptDone = null;
    dialogOpen = false;
    if (done) done(ok ? password : null);
  }

  function submitUnlock() {
    if (!ui) return;
    var password = String(ui.mp.value || '');
    if (!password) {
      try { ui.mp.focus(); } catch (e) { /* 忽略 */ }
      return;
    }
    ui.mp.value = '';
    uiSetState('hidden');
    finishUnlock(true, password);
  }

  function showUnlockRow(keepLong) {
    return new Promise(function (resolve) {
      ensureUi();
      uiClearTimers();
      dialogOpen = true;
      uiPromptDone = resolve;
      uiLockHover = !keepLong;
      ui.mp.value = '';
      ui.badge.textContent = '钥';
      ui.title.textContent = '';
      ui.sub.textContent = '';
      uiSetState('locked');
      if (keepLong) scheduleNeedHide();
      setTimeout(function () {
        try { ui.mp.focus(); } catch (e) { /* 页面可能禁止聚焦 */ }
      }, 30);
    });
  }

  // ---------- 账号下拉（Edge 风格） ----------

  function onKeyClick(e) {
    e.preventDefault();
    e.stopPropagation();
    if (uiSaveHold && uiSaveRec) { restoreSave(); return; }   // 先处理待保存，再走填写
    if (!ui || ui.key.hidden) return;
    var fields = (uiEntry && uiEntry.password && uiEntry.password.isConnected) ? uiEntry : findLoginForm();
    if (!fields) { uiToast('当前页面没有可填写的密码框'); return; }
    setEntry(fields);
    if (!unlockState()) {
      // 未解锁：先在岛内输主密码，解锁成功后接着走填写。
      showUnlockRow(true).then(function (pw) {
        if (!pw) return;
        ensureData(pw).then(function (ok) {
          if (!ok) return;                       // 失败提示由 ensureData 给出
          var fresh = findLoginForm();
          if (!fresh) { uiToast('当前页面没有可填写的密码框'); return; }
          setEntry(fresh);
          var list = [];
          try { list = matchingItems(); } catch (err) { list = []; }
          if (!list.length) { uiToast('此站点在密钥坞里没有匹配的账号'); return; }
          if (list.length === 1) { fillAccount(list[0], fresh); return; }
          openFly(list, fresh);
        });
      });
      return;
    }
    if (!ui.fly.hidden) { closeFly(); return; }
    var items = accountCount() ? matchingItems() : [];
    if (!items.length) { uiToast('此站点在密钥坞里没有匹配的账号'); return; }
    if (items.length === 1) { fillAccount(items[0], fields); return; }
    openFly(items, fields);
  }

  // Top Layer：现代浏览器用 manual popover 把下拉提到所有层叠上下文之上；
  // 不支持或失败时回退到现有 z-index:2147483647。
  function openFlyTop() {
    if (!ui || !ui.fly || flyTopOpen || flyPopoverBroken) return;
    var fly = ui.fly;
    try {
      if (!fly.hasAttribute('popover')) fly.setAttribute('popover', 'manual');
      if (typeof fly.showPopover !== 'function') throw new Error('no popover');
      fly.showPopover();
      flyTopOpen = true;
    } catch (e) {
      flyPopoverBroken = true;
      flyTopOpen = false;
      try { fly.removeAttribute('popover'); } catch (e2) { /* 忽略 */ }
      try { if (typeof fly.hidePopover === 'function') fly.hidePopover(); } catch (e3) { /* 忽略 */ }
    }
  }

  function closeFlyTop() {
    if (!ui || !ui.fly || !flyTopOpen) return;
    flyTopOpen = false;
    try { if (typeof ui.fly.hidePopover === 'function') ui.fly.hidePopover(); } catch (e) { /* 忽略 */ }
  }

  function openFly(items, fields) {
    if (!items || !items.length) return;
    ensureUi();
    var target = fields || uiEntry || findLoginForm();
    if (!target) { uiToast('当前页面没有可填写的密码框'); return; }
    uiEntry = target;
    var fly = ui.fly;
    fly.innerHTML = '';
    fly.appendChild(mk('div', 'fly-head', '选择要填入的账号'));
    uiFlyRows = items.map(function (item) {
      var row = mk('button', 'fly-row');
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.appendChild(mk('span', 'av', badgeChar(item.username)));
      var box = mk('span', 'row-text');
      box.appendChild(mk('span', 'row-u', item.username));
      box.appendChild(mk('span', 'row-s', item.title || keyOf(item.url)));
      row.appendChild(box);
      var mark = mk('span', 'row-mark');
      mark.innerHTML = '<svg viewBox="0 0 20 20"><path d="M16.7 3.3a6 6 0 0 0-8.5 0 6 6 0 0 0-.7 7.6l-4 4a1 1 0 0 0 0 1.4l.6.6a1 1 0 0 0 1.4 0l4-4a6 6 0 0 0 7.2-9.6Zm-2.1 2.1a3 3 0 1 1-4.2 4.2 3 3 0 0 1 4.2-4.2Z"/></svg>';
      row.appendChild(mark);
      row.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeFly();
        fillAccount(item, target);
      });
      row.addEventListener('mouseenter', function () {
        setFlyActive(uiFlyRows.indexOf(row));
      });
      fly.appendChild(row);
      return row;
    });
    fly.hidden = false;
    openFlyTop();
    // 发现新版本时在列表底部加一行入口；点击打开安装地址，由管理器弹安装页。
    if (latestVersion) {
      var up = mk('button', 'fly-row');
      up.type = 'button';
      up.appendChild(mk('span', 'av', '↑'));
      var upText = mk('span', 'row-text');
      upText.appendChild(mk('span', 'row-u', '有新版本 v' + latestVersion));
      upText.appendChild(mk('span', 'row-s', '点击更新脚本'));
      up.appendChild(upText);
      up.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeFly();
        openUpdate();
      });
      fly.appendChild(up);
    }
    placeFly(target);
    requestAnimationFrame(function () { if (ui) ui.fly.classList.add('open'); });
    ui.key.setAttribute('aria-expanded', 'true');
    setFlyActive(uiFlyRows.length ? 0 : -1);   // 默认选中第一条，打开后可直接回车填入
  }

  // 下拉定位：默认在密码框下方，但会避让同一表单里的按钮/输入框等可交互元素，
  // 避免像阿里云登录页那样把紧贴密码框的「登录」按钮压住；空间不够时依次尝试
  // 表单下方、密码框上方、表单上方与左右两侧，最后才回退默认位置。
  function placeFly(fields) {
    if (!ui || !fields || !fields.password) return;
    var fly = ui.fly;
    var rect = fields.password.getBoundingClientRect();
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var margin = 8;
    var gap = 6;
    var width = Math.max(240, Math.round(rect.width + 28));
    if (width > vw - margin * 2) width = Math.max(200, vw - margin * 2);
    fly.style.width = width + 'px';
    fly.style.maxHeight = 'none';
    var natural = fly.offsetHeight || 160;

    var scope = fields.form || scopeOf(fields.password);
    var obstacles = [];
    if (scope && scope !== document.body && scope !== document.documentElement) {
      var list = scope.querySelectorAll('button, input, select, textarea, a[href]');
      for (var i = 0; i < list.length; i++) {
        if (visible(list[i])) obstacles.push(list[i].getBoundingClientRect());
      }
    }
    var sRect = scope && scope.getBoundingClientRect ? scope.getBoundingClientRect() : null;
    var alignLeft = Math.max(margin, Math.min(vw - margin - width, rect.left));
    var cands = [
      { top: rect.bottom + gap, left: alignLeft },
      { top: (sRect ? sRect.bottom : rect.bottom) + gap, left: alignLeft },
      { top: rect.top - gap - natural, left: alignLeft },
      { top: (sRect ? sRect.top : rect.top) - gap - natural, left: alignLeft },
      { top: rect.top, left: rect.right + gap },
      { top: rect.top, left: rect.left - gap - width }
    ];
    var best = null;
    for (var c = 0; c < cands.length; c++) {
      var cd = cands[c];
      var left = Math.max(margin, Math.min(vw - margin - width, cd.left));
      var maxH = vh - margin - cd.top;
      if (cd.top < margin || maxH < 96) continue;
      var h = Math.min(natural, maxH);
      var box = { left: left, top: cd.top, right: left + width, bottom: cd.top + h };
      var overlap = 0;
      for (var k = 0; k < obstacles.length; k++) {
        var o = obstacles[k];
        var ox = Math.min(box.right, o.right) - Math.max(box.left, o.left);
        var oy = Math.min(box.bottom, o.bottom) - Math.max(box.top, o.top);
        if (ox > 0 && oy > 0) overlap += ox * oy;
      }
      if (!best || overlap < best.overlap) {
        best = { left: left, top: cd.top, maxH: maxH, overlap: overlap };
      }
      if (overlap === 0) break;
    }
    if (!best) {
      var top = Math.max(margin, rect.bottom + gap);
      best = { left: alignLeft, top: top, maxH: Math.max(120, vh - margin - top), overlap: 0 };
    }
    fly.style.left = Math.round(best.left) + 'px';
    fly.style.top = Math.round(best.top) + 'px';
    fly.style.maxHeight = Math.max(120, Math.round(best.maxH)) + 'px';
  }

  function closeFly() {
    if (!ui || !ui.fly) return;
    ui.fly.classList.remove('open');
    ui.key.setAttribute('aria-expanded', 'false');
    setFlyActive(-1);
    setTimeout(function () {
      if (ui && ui.fly && !ui.fly.classList.contains('open')) {
        closeFlyTop();
        ui.fly.hidden = true;
      }
    }, 190);
  }

  function setFlyActive(i, focus) {
    uiFlyActive = i;
    for (var k = 0; k < uiFlyRows.length; k++) {
      var row = uiFlyRows[k];
      var on = k === i;
      row.classList.toggle('active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && focus) { try { row.focus(); } catch (e) { /* 忽略 */ } }
    }
  }

  // ---------- 保存提示（岛内，12 秒无操作收回） ----------

  function doSave() {
    var snap = uiSaveRec;
    var existing = uiSaveExisting;
    if (!snap) { uiSetState('hidden'); return; }
    uiSaveRec = null;
    uiSaveExisting = null;
    uiBusy('正在保存…');
    (async function () {
      try {
        var saved = await vault.saveItem({
          id: existing ? existing.id : undefined,
          url: existing && existing.url ? existing.url : snap.url,
          title: existing && existing.title ? existing.title : (snap.title || hostname()),
          username: snap.username,
          password: snap.password
        });
        clearStep();
        clearPending();
        saveCacheSnapshot();
        refreshUi();
        uiToast(saved && saved.pending ? '已保存到本机' : '已保存');
      } catch (e) {
        uiToast('保存失败');
      }
    })();
  }

  function doLater() {
    clearStep();
    clearPending();
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    uiSetState('hidden');
    refreshUi();
  }

  function doNeverSave() {
    var snap = uiSaveRec;
    var base = (snap && snap.base) || siteKey();
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    clearPending();
    (async function () {
      try { await vault.addNeverSave(base); } catch (e) { /* 失败也不影响本次选择 */ }
      clearStep();
      uiToast('已加入永不保存');
    })();
  }

  function promptSave(snap, stayMs) {
    if (!snap || !snap.password) return;
    if (neverSaved(snap.base)) { clearPending(); return; }

    var items = [];
    try { items = matchingItems(snap.base); } catch (e) { items = []; }
    var existing = null;
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].username) === snap.username) { existing = items[i]; break; }
    }
    if (existing && existing.password === snap.password) {    // 完全一致，不打扰
      clearStep();
      clearPending();
      return;
    }

    ensureUi();
    uiClearTimers();
    if (!ui.fly.hidden) closeFly();
    uiSaveRec = snap;
    uiSaveExisting = existing;
    ui.badge.textContent = badgeChar(snap.host || hostname());
    ui.title.textContent = existing ? '更新密码？' : '保存密码？';
    ui.sub.textContent = '';
    ui.saveBtn.textContent = existing ? '更新' : '保存';
    uiSaveHold = false;
    uiSaveStay = stayMs || NEED_MS;
    uiSetState('save');
    scheduleSaveHide();
    refreshUi();
  }

  // ---------- 同步 ----------

  function syncFromUi() {
    if (!unlockState()) { uiToast('请先解锁'); return; }
    if (syncing) { uiBusy('正在同步…'); return; }
    // 离线解锁后没有令牌：先补一次登录（需要主密码），成功后自动补传离线改动。
    if (!api.getToken()) { reloginForSync(); return; }
    uiBusy('正在同步…');
    syncNow().then(function (ok) {
      refreshUi();
      if (ok) { uiToast('已同步'); return; }
      uiToast(online ? '同步未完成' : '离线，稍后自动重试');
    });
  }

  // 岛内「同步」在离线解锁（无令牌）时走这里：输一次主密码换取令牌并补传。
  function reloginForSync() {
    showUnlockRow(true).then(function (pw) {
      if (!pw) return;
      (async function () {
        uiBusy('正在登录…');
        try {
          await vault.unlock(pw, deviceName());
          await saveSession();
          saveCacheSnapshot();
          var ok = await syncNow();
          refreshUi();
          uiToast(ok ? '已补传' : '已登录，补传稍后重试');
        } catch (e) {
          var code = e && e.code;
          uiToast(code === 'AUTH_FAILED' ? '主密码错误'
            : (code === 'NETWORK' ? '连不上 NAS' : '登录失败'));
        }
      })();
    });
  }

  // ---------- 视口变化 ----------

  function onViewportChange() {
    repositionKey();
    if (ui && ui.fly && !ui.fly.hidden && uiEntry) placeFly(uiEntry);
  }

  // 断网时用本机缓存解锁：kdf 参数与 wrappedVK 都在缓存里，主密码只在内存里用。
  // 连续失败 5 次锁 15 分钟，避免离线被无限次猜主密码。
  async function offlineUnlock(pw) {
    var store = cache();
    var until = store.offlineLockedUntil();
    if (until) {
      var lockErr = new Error('离线尝试过多');
      lockErr.code = 'LOCKED';
      lockErr.minutes = Math.max(1, Math.ceil((until - Date.now()) / 60000));
      throw lockErr;
    }
    var material = store.unlockMaterial();
    var snap = store.readCache();
    if (!material || !snap) {
      var noCache = new Error('本机没有离线缓存');
      noCache.code = 'NO_CACHE';
      throw noCache;
    }
    try {
      await vault.unlockOffline(pw, material, snap);
    } catch (e) {
      if (e && e.code === 'AUTH_FAILED') store.noteOfflineFail();
      throw e;
    }
    store.clearOfflineFail();
    // 服务端要求联网时补传离线解锁记录（api_v1.go unlocksOffline）。
    store.enqueueUnlock(Date.now());
    markOffline();
    return true;
  }

  // 保证已解锁且已拉取数据；并发调用复用同一个 Promise。
  function ensureData(password) {
    if (vault && vault.state === 'unlocked') return Promise.resolve(true);
    if (loading) return loading;
    ensureClients();
    loading = (async function () {
      try {
        var pw = password;
        if (!pw) {
          // 先尝试复用本浏览器会话的解锁状态，避免每个标签页都输主密码。
          if (await adoptSession()) {
            refreshUi();
            maybePromptSave();
            return true;
          }
          pw = await showUnlockRow(true);          // 岛内一行输入主密码
          if (!pw) return false;
        }
        uiBusy('正在解锁…');
        var offline = false;
        var hadCache = false;
        try { hadCache = !!cache().readCache(); } catch (e) { hadCache = false; }
        try {
          // 有本地密文快照时不等待同步：解出 VK 就先用缓存，同步放后台。
          await vault.unlock(pw, deviceName(), hadCache ? { skipSync: true } : undefined);
          await saveSession();
          if (hadCache) {
            await hydrateFromCache();
            if (!bgSyncing) bgSyncing = verifyAndSync();
          } else {
            // 拿到新令牌后立即补传离线队列（含离线解锁记录），DESIGN 6.5。
            await syncNow();
          }
        } catch (e) {
          if (!e || e.code !== 'NETWORK') throw e;
          // 网络不可达：改用本地密文缓存离线解锁（DESIGN 4.5 方案 A）。
          await offlineUnlock(pw);
          // 离线解锁也写共享会话（VK + 空令牌），其他标签页可直接用本地缓存填写。
          await saveSession();
          offline = true;
        }
        if (!offline) {
          saveCacheSnapshot();
          markOnline();
        }
        uiSetState('hidden');
        refreshUi();
        uiToast('已解锁');                    // 1.2 秒结果提示；若有保存提示会被它覆盖
        maybePromptSave();
        return true;
      } catch (e) {
        if (!(e && (e.code === 'AUTH_FAILED' || e.code === 'LOCKED' || e.code === 'NO_CACHE'))) {
          lockLocal();
        }
        refreshUi();
        var code = e && e.code;
        var msg = code === 'AUTH_FAILED' ? '主密码错误'
          : (code === 'NETWORK' ? '连不上密钥坞（NAS）'
            : (code === 'LOCKED' ? (e && e.minutes
              ? '尝试过于频繁，请 ' + e.minutes + ' 分钟后再试'
              : '尝试过于频繁，请稍后再试')
              : (code === 'NO_CACHE'
                ? '本机没有缓存，请先连上 NAS 解锁一次'
                : '解锁失败')));
        uiToast(msg);
        return false;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  // 不弹对话框的解锁尝试：仅复用本浏览器会话；失败由调用方显示解锁图标。
  function ensureDataQuiet() {
    if (vault && vault.state === 'unlocked') return Promise.resolve(true);
    if (loading) return loading.then(function (v) { return v === true; });
    if (adopting) return adopting;
    ensureClients();
    adopting = adoptSession().then(function (ok) {
      adopting = null;
      return ok;
    }, function () {
      adopting = null;
      return false;
    });
    return adopting;
  }

  // ---------- 脚本版本自检 ----------

  // 更新源是服务端（@updateURL 指向 KD_PUBLIC_URL 下的 .meta.js），不是 GitHub：
  // 先升级镜像，服务端才会返回新的 @version。每分钟最多检查一次，失败静默。
  var CHECK_KEY = 'kd.updatecheck';
  var CHECK_TTL = 60 * 1000;            // 1 分钟：meta 只有几百字节，新版本发布后尽快能发现
  var UPDATE_SKIP_KEY = 'kd.update.skip';  // 点过「稍后」的版本号，同版本不再弹浮条
  var latestVersion = '';

  function scriptBase() {
    return API_BASE.replace(/\/+$/, '') + '/' + (LAN_MODE ? 'keydock.lan' : 'keydock');
  }

  function versionCmp(a, b) {
    var pa = String(a || '').split('.');
    var pb = String(b || '').split('.');
    for (var i = 0; i < 3; i++) {
      var na = parseInt(pa[i], 10) || 0;
      var nb = parseInt(pb[i], 10) || 0;
      if (na !== nb) return na > nb ? 1 : -1;
    }
    return 0;
  }

  function newerVersion(ver) {
    return !!ver && versionCmp(ver, VERSION) > 0;
  }

  function openUpdate() {
    try { window.open(scriptBase() + '.user.js', '_blank', 'noopener'); } catch (e) { /* 忽略 */ }
  }

  // 用户对该版本点过「稍后」，同版本不再弹更新浮条。
  function updateSkipped(ver) {
    var s = '';
    try { s = gmGet(UPDATE_SKIP_KEY) || ''; } catch (e) { s = ''; }
    return String(s) === String(ver || '');
  }

  // 独立更新浮条：常驻右下角，不自动消失，直到点「立即更新」或「稍后」。
  function showUpdateBar(ver) {
    if (!ver) return;
    ensureUi();
    if (!ui || !ui.updbar) return;
    if (updateSkipped(ver)) { ui.updbar.hidden = true; return; }
    ui.updText.textContent = '密钥坞有新版本 v' + ver;
    ui.updSub.textContent = '点「立即更新」安装新脚本';
    ui.updbar.hidden = false;
    ui.updbar.setAttribute('data-ver', ver);
  }

  function checkUpdate() {
    var rec = null;
    try { rec = JSON.parse(gmGet(CHECK_KEY) || ''); } catch (e) { rec = null; }
    // 脚本刚升级过（记录里的 self 与当前版本不同）就立刻重查，不受节流限制。
    if (rec && rec.at && rec.self === VERSION && Date.now() - rec.at < CHECK_TTL) {
      if (newerVersion(rec.latest)) {
        latestVersion = rec.latest;
        showUpdateBar(rec.latest);
        refreshUi();
      }
      return;
    }
    GM_xmlhttpRequest({
      method: 'GET',
      url: scriptBase() + '.meta.js',
      timeout: REQUEST_TIMEOUT,
      onload: function (res) {
        var m = res && res.responseText ? /@version\s+([0-9][0-9.]*)/.exec(res.responseText) : null;
        var latest = m ? m[1] : '';
        try { gmSet(CHECK_KEY, JSON.stringify({ at: Date.now(), latest: latest, self: VERSION })); } catch (e) { /* 忽略 */ }
        if (!newerVersion(latest)) return;
        latestVersion = latest;
        showUpdateBar(latest);             // 常驻浮条，不自动消失
        refreshUi();                       // 让细条角标与岛内提示立刻生效
      },
      onerror: function () { /* 静默 */ },
      ontimeout: function () { /* 静默 */ }
    });
  }

  // ---------- 站点匹配 ----------

  function itemMatches(item, key) {
    var k = keyOf(item.url);
    if (!k) return false;
    // 只看 host:port，不做主域合并：同一主机的不同端口是不同站点。
    return k === (key || siteKey());
  }

  function matchingItems(key) {
    return vault.items().filter(function (it) {
      return it && it.username && it.password && itemMatches(it, key);
    });
  }

  function neverSaved(key) {
    if (!vault || vault.state !== 'unlocked') return false;
    var b = key || siteKey();
    var list = vault.neverSave();
    // 旧记录只存了主机名，仍按主机兜底。
    return list.some(function (n) { return n.host === b || n.host === hostname(); });
  }

  // ---------- 分步登录（DESIGN 6.3） ----------

  function readStep() {
    var raw = gmGet(STEP_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return null; }
    if (!o || o.v !== 1 || !o.base || !o.username) return null;
    if (!o.at || Date.now() - o.at > STEP_TTL || o.at > Date.now() + 5000) {
      gmSet(STEP_KEY, '');
      return null;
    }
    return o;
  }

  function writeStep(username) {
    gmSet(STEP_KEY, JSON.stringify({
      v: 1, base: siteKey(), username: String(username || ''), at: Date.now()
    }));
  }

  function clearStep() {
    gmSet(STEP_KEY, '');
  }

  function stepUsername() {
    var step = readStep();
    if (!step || step.base !== siteKey()) return '';
    return step.username;
  }

  // 只有用户名框（没有可见密码框）的表单，且输入框明显是账号类字段。
  function findUsernameOnlyForm() {
    var pwds = document.querySelectorAll('input[type="password"]');
    for (var i = 0; i < pwds.length; i++) {
      if (visible(pwds[i])) return null;
    }
    var list = [];
    var all = document.querySelectorAll('input');
    for (var j = 0; j < all.length; j++) {
      var type = String(all[j].type || 'text').toLowerCase();
      if ((type === 'text' || type === 'email' || type === 'tel') && visible(all[j])) {
        list.push(all[j]);
      }
    }
    if (list.length !== 1) return null;
    var input = list[0];
    var form = input.form || input.closest('form');
    if (!form) return null;
    var ac = String(input.getAttribute('autocomplete') || '').toLowerCase();
    var name = String(input.getAttribute('name') || '').toLowerCase() + ' ' +
      String(input.id || '').toLowerCase();
    if (ac !== 'username' && ac !== 'email' && !/user|login|account|email|phone|mail|mobile/.test(name)) {
      return null;
    }
    return { form: form, username: input };
  }

  function captureStep(target) {
    var form = target && (target.form || (target.closest ? target.closest('form') : null));
    if (!form) return false;
    var fields = findUsernameOnlyForm();
    if (!fields || fields.form !== form) return false;
    var value = String(fields.username.value || '').trim();
    if (!value || value.length > 120) return false;
    writeStep(value);
    return true;
  }

  function applyStepUsername(fields) {
    if (!fields || !fields.username) return false;
    if (String(fields.username.value || '').trim()) return false;
    var name = stepUsername();
    if (!name) return false;
    return fillValue(fields.username, name);
  }

  // ---------- 表单识别与填写 ----------

  function visible(el) {
    if (!el || el.disabled || el.type === 'hidden' || el.readOnly) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    var rect = el.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) return true;
    // 后台标签页或尚未参与布局时 rect 为 0，退回样式尺寸判断，避免整页识别失效。
    if (rect.width > 1 || rect.height > 1) return false;
    return !!(el.offsetWidth > 1 && el.offsetHeight > 1 && el.getClientRects().length);
  }

  function textInputsIn(scope) {
    var list = [];
    var nodes = scope.querySelectorAll('input');
    for (var i = 0; i < nodes.length; i++) {
      var type = String(nodes[i].type || 'text').toLowerCase();
      if ((type === 'text' || type === 'email' || type === 'tel') && visible(nodes[i])) {
        list.push(nodes[i]);
      }
    }
    return list;
  }

  // 注册、改密、找回密码里的密码框：不作为登录入口。
  function isNonLoginPassword(pw) {
    var ac = String(pw.getAttribute('autocomplete') || '').toLowerCase();
    if (ac === 'new-password') return true;
    var name = String(pw.getAttribute('name') || '').toLowerCase();
    var id = String(pw.id || '').toLowerCase();
    return /confirm|repass|repeat|newpass|new_password|newpwd/.test(name) ||
      /confirm|repass|repeat|newpass|new_password|newpwd/.test(id);
  }

  // 登录密码框打分：分越高越像“当前密码”登录框，用于多密码框页面的挑选。
  // 登录字样只做加分，不作为单独触发条件。
  function passwordScore(form, password) {
    var score = 0;
    var ac = String(password.getAttribute('autocomplete') || '').toLowerCase();
    if (ac === 'current-password') score += 6;
    var name = String(password.getAttribute('name') || '').toLowerCase();
    if (/^(password|passwd|pwd|pass)$/.test(name)) score += 4;
    if (isNonLoginPassword(password)) score -= 6;
    // 同一容器出现第二个可见密码框（确认密码）通常是注册或改密页。
    var pwAll = form.querySelectorAll('input[type="password"]');
    var pwVisible = 0;
    for (var i = 0; i < pwAll.length; i++) { if (visible(pwAll[i])) pwVisible++; }
    if (pwVisible > 1) score -= 5;
    if (form.querySelector('input[type="submit"], button[type="submit"]')) score += 2;
    // 容器内出现“登录/登入/Login”等字样时加分（body 级容器不算，避免页头链接误导）。
    if (form !== document.body) {
      var words = String(form.textContent || '').slice(0, 400).toLowerCase();
      if (/登录|登入|登陆|log ?in|sign ?in/.test(words)) score += 3;
      if (/注册|找回密码|重置密码|忘记密码|sign ?up|register|forgot|reset/.test(words)) score -= 4;
    }
    var inputs = form.querySelectorAll('input').length;
    score -= Math.min(inputs, 12) * 0.1;      // 字段越多越不像登录框
    if (textInputsIn(form).length >= 1) score += 2;
    return score;
  }

  // 密码框所属的作用域：优先 form；无 form 的页面（Layui/若依等 AJAX 登录）
  // 向上找最近的、含文本输入框的容器，最多 6 层，兜底整个 body。
  function scopeOf(pw) {
    var f = pw.form || pw.closest('form');
    if (f) return f;
    var node = pw.parentElement;
    var depth = 0;
    while (node && node !== document.body && depth < 6) {
      if (node.querySelector('input[type="text"], input[type="email"], input[type="tel"]')) return node;
      node = node.parentElement;
      depth++;
    }
    return document.body;
  }

  // 返回 {form, username, password}；识别不出登录表单时返回 null。
  function findLoginForm() {
    var pwds = [];
    var all = document.querySelectorAll('input[type="password"]');
    for (var i = 0; i < all.length; i++) {
      if (visible(all[i])) pwds.push(all[i]);
    }
    if (!pwds.length) return null;

    // 多个密码框（注册、找回密码、改密）不直接放弃，按登录特征打分后取最高的一个。
    var best = null;
    for (var j = 0; j < pwds.length; j++) {
      var pw = pwds[j];
      var f = scopeOf(pw);
      if (!f) continue;
      if (isNonLoginPassword(pw)) continue;
      var ac = String(pw.getAttribute('autocomplete') || '').toLowerCase();
      if (ac === 'new-password') continue;
      var score = passwordScore(f, pw);
      if (!best || score > best.score) best = { form: f, password: pw, score: score };
    }
    if (!best) return null;
    var password = best.password;
    var form = best.form;

    var texts = textInputsIn(form).filter(function (el) { return el !== password; });
    // 密码框之后通常没有用户名；只取密码框之前的候选。
    var before = texts.filter(function (el) {
      return !!(password.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
    });
    var pool = before.length ? before : texts;

    var scored = pool.map(function (el) {
      var name = String(el.getAttribute('name') || '').toLowerCase();
      var id = String(el.id || '').toLowerCase();
      var ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
      var score = 0;
      if (ac === 'username' || ac === 'email') score += 5;
      if (/user|login|account|email|phone|mail/.test(name) || /user|login|account|email|phone|mail/.test(id)) score += 4;
      if (String(el.type).toLowerCase() === 'email') score += 2;
      return { el: el, score: score };
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    // 没有像用户名的输入框时只填密码，不猜账号，避免填错位置。
    var username = scored.length && scored[0].score > 0 ? scored[0].el : null;
    if (username && username === password) username = null;
    return { form: form, username: username, password: password };
  }

  // 识别不到登录表单时持续观察：密码框常在点击后才渲染（弹窗登录）。
  // MutationObserver 合并变化 + 2 秒轮询兜底；识别到即停，入口消失后再次武装。
  var watchTimer = null;
  var watchObserver = null;
  var watchTick = null;

  function stopWatchForm() {
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
    if (watchTick) { clearTimeout(watchTick); watchTick = null; }
    if (watchObserver) { watchObserver.disconnect(); watchObserver = null; }
  }

  function watchForLoginForm() {
    if (uiEntry || watchObserver) return;
    var probe = function () {
      if (document.hidden) return;            // 后台标签页没有布局尺寸，等回前台再试
      if (!findLoginForm()) return;
      stopWatchForm();
      autoFill();
    };
    watchTimer = setInterval(probe, 2000);
    try {
      watchObserver = new MutationObserver(function () {
        if (watchTick) return;
        watchTick = setTimeout(function () { watchTick = null; probe(); }, 400);
      });
      watchObserver.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { watchObserver = null; }
  }

  function fillValue(input, value) {
    var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (!desc || typeof desc.set !== 'function') return false;
    desc.set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // 只填不提交；不改页面样式、不弹「已填写」提示。
  function fillAccount(account, ready) {
    var fields = ready || findLoginForm();
    if (!fields) { uiToast('当前页面没有可填写的密码框'); return false; }
    var ok = true;
    if (fields.username && account.username) {
      ok = fillValue(fields.username, account.username) && ok;
    }
    ok = fillValue(fields.password, account.password) && ok;
    if (!ok) uiToast('无法写入该输入框，已放弃填写');
    return ok;
  }

  // 自动填写：HTTPS 顶层页、或与顶层同主域的 iframe（DESIGN 6.3 / 4.8）。
  var autoFillRunning = false;

  async function autoFill() {
    if (autoFillRunning) return;
    autoFillRunning = true;
    try {
      var fields = findLoginForm();
      setEntry(fields);                      // 细条与小钥匙只在识别到登录表单时出现
      if (!fields) { watchForLoginForm(); return; }
      stopWatchForm();
      // HTTP 页面与跨主域 iframe 只留入口，点小钥匙后才解锁与填写（DESIGN 4.10 / 6.3）。
      if (!canAutoFillHere()) return;

      var ok = await ensureDataQuiet();
      if (!ok) { refreshUi(); return; }       // 未解锁：只留灰色入口
      refreshUi();
      if (neverSaved()) return;

      applyStepUsername(fields);
      var items = [];
      try { items = matchingItems(); } catch (e) { items = []; }
      if (!items.length) return;
      if (items.length === 1) {
        fillAccount(items[0], fields);
        return;
      }
      // 多个账号时不自动展开下拉，避免一进页面就盖住登录按钮；由用户点小钥匙选择。
    } finally {
      autoFillRunning = false;
    }
  }

  // ---------- 保存提示（跨页面暂存 10 分钟，DESIGN 6.2） ----------

  // 本次页面已提示过的待保存记录时间戳：同一份记录只弹一次，避免反复打扰。
  var pendingShownAt = 0;

  function readPending() {
    var raw = gmGet(PENDING_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { clearPending(); return null; }
    if (!o || o.v !== 1 || !o.base || !o.password) { clearPending(); return null; }
    if (!o.at || Date.now() - o.at > PENDING_TTL || o.at > Date.now() + 5000) {
      clearPending();
      return null;
    }
    return o;
  }

  function writePending(rec) {
    gmSet(PENDING_KEY, JSON.stringify({
      v: 1, base: rec.base, host: rec.host, title: rec.title, url: rec.url,
      username: rec.username, password: rec.password, at: Date.now()
    }));
  }

  function clearPending() {
    gmSet(PENDING_KEY, '');
  }

  function captureFromEvent(target) {
    var fields = findLoginForm();
    var form = null;
    var user = '';
    var pass = '';
    if (fields && fields.password) {
      form = fields.form;
      var inScope = !form || form === target
        || (form.contains && target && form.contains(target));
      if (!inScope) return;
      user = fields.username ? String(fields.username.value || '') : '';
      pass = String(fields.password.value || '');
    } else {
      // 提交瞬间表单结构可能已变化（密码框被清空/重建）：退回到事件目标所在容器直接取值。
      var scope = target && (target.form || (target.closest ? target.closest('form') : null));
      if (!scope || !scope.querySelector) return;
      var pw = scope.querySelector('input[type="password"]');
      if (!pw) return;
      pass = String(pw.value || '');
      var un = scope.querySelector('input[type="text"], input[type="email"], input[type="tel"]');
      user = un ? String(un.value || '') : '';
    }
    if (!pass) return;
    if (!user) user = stepUsername();   // 分步登录：用户名来自上一页
    writePending({
      base: siteKey(),
      host: hostname(),
      title: document.title || hostname(),
      url: location.origin + location.pathname,
      username: user,
      password: pass
    });
  }

  function maybePromptSave() {
    if (dialogOpen) return;                        // 解锁对话框打开时先让路，稍后由解锁流程触发
    if (!vault || vault.state !== 'unlocked') return; // 锁定时保留待保存记录
    var rec = readPending();
    if (!rec) return;
    if (pendingShownAt === rec.at) return;         // 同一份记录本页只弹一次
    pendingShownAt = rec.at;
    // 关键：这里不再 clearPending()。提示出现后页面可能马上跳转，记录要留给新页面接着弹；
    // 只有用户点了「保存 / 不保存 / 永不保存 / 关闭」才清除（v1.2.1）。
    promptSave(rec, findLoginForm() ? NEED_MS : 30000);
  }

  function onDocumentSubmit(e) {
    captureFromEvent(e.target);
    captureStep(e.target);
    setTimeout(maybePromptSave, 700);
  }

  function onClickCapture(e) {
    var el = e.target;
    if (!el || !el.closest) return;
    if (ui && el === ui.host) return;                       // 点到密钥坞自己的界面
    if (ui && ui.fly && !ui.fly.hidden) { closeFly(); return; }
    var btn = el.closest('button, input[type="submit"], input[type="button"]');
    if (!btn) return;
    captureFromEvent(btn);
    captureStep(btn);
    setTimeout(maybePromptSave, 700);
  }

  function onKeydownCapture(e) {
    if (e.key === 'Escape') {
      if (ui && ui.fly && !ui.fly.hidden) { closeFly(); return; }
      if (uiState !== 'hidden') uiHide();
      return;
    }
    if (ui && ui.fly && !ui.fly.hidden) {                  // 下拉键盘导航
      if (!uiFlyRows.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFlyActive((uiFlyActive + 1) % uiFlyRows.length, true);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFlyActive((uiFlyActive - 1 + uiFlyRows.length) % uiFlyRows.length, true);
        return;
      }
      if (e.key === 'Enter' && uiFlyActive >= 0) {
        e.preventDefault();
        uiFlyRows[uiFlyActive].click();
        return;
      }
      if (e.key >= '1' && e.key <= '9') {
        var idx = Number(e.key) - 1;
        if (idx < uiFlyRows.length) {
          e.preventDefault();
          uiFlyRows[idx].click();
        }
        return;
      }
      return;
    }
    // 密码框聚焦时按 ↓：打开多账号选择（单账号直接填入）；下拉已打开时 ↓ 由上面处理。
    if (e.key === 'ArrowDown') {
      var t = e.target;
      if (t && t.tagName === 'INPUT' && String(t.type || '').toLowerCase() === 'password') {
        var onlyFields = findLoginForm();
        if (onlyFields && onlyFields.password === t) {
          if (uiSaveHold && uiSaveRec) return;
          e.preventDefault();
          ensureUi();
          if (ui && !ui.key.hidden) onKeyClick({ preventDefault: function () {}, stopPropagation: function () {} });
          return;
        }
      }
    }
    if (e.key !== 'Enter') return;
    captureFromEvent(e.target);
    captureStep(e.target);
    setTimeout(maybePromptSave, 700);
  }

  // 页面跳转后：新页面检查是否有本站待保存凭据。
  async function appearPending() {
    if (!readPending()) return;
    var ok = await ensureDataQuiet();
    if (!ok) return;
    maybePromptSave();
  }

  // ---------- 跨标签页复用（同一个浏览器只输一次主密码） ----------

  var sessionAt = 0;

  // 别的标签页写入新会话后，本页自动复用并重新识别表单。
  function adoptForeignSession() {
    if (vault && vault.state === 'unlocked') return;
    ensureDataQuiet().then(function (ok) {
      if (!ok) return;
      refreshUi();
      autoFill();
    });
  }

  // 原生变更通知优先，轮询兜底（管理器不支持监听时）。
  function watchSession() {
    var cur = readSession();
    sessionAt = cur ? (cur.at || 0) : 0;
    if (typeof GM_addValueChangeListener === 'function') {
      try {
        GM_addValueChangeListener(SESSION_KEY, function (name, oldValue, newValue, remote) {
          if (!remote) return;
          var s = null;
          try { s = JSON.parse(String(newValue || 'null')); } catch (e) { s = null; }
          if (!s || !s.vk) return;
          if (s.at && s.at === sessionAt) return;
          sessionAt = s.at || 0;
          adoptForeignSession();
        });
      } catch (e) { /* 忽略：交给下面的轮询 */ }
    }
    setInterval(function () {
      if (document.hidden) return;
      if (vault && vault.state === 'unlocked') return;
      var s = readSession();
      if (!s) return;
      if (s.at && s.at === sessionAt) return;
      sessionAt = s.at || 0;
      adoptForeignSession();
    }, 4000);
  }

  // ---------- 初始化 ----------

  function boot() {
    ensureClients();
    document.addEventListener('submit', onDocumentSubmit, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('keydown', onKeydownCapture, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange, true);
    // 标签切回前台：先补一次表单识别（后台标签页没有布局尺寸，识别会失败），再按需重试同步。
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      // 切回前台先静默复用同浏览器的解锁状态：Edge 等浏览器会节流后台标签的定时器，
      // 只靠 watchSession 的轮询会让人误以为「每个标签页都要输主密码」（v1.2.3）。
      if (!(vault && vault.state === 'unlocked')) adoptForeignSession();
      setTimeout(autoFill, 200);
      if (online) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      syncNow();
    });

    // 单页应用路由变化后重试识别。
    setInterval(function () {
      if (uiEntry) repositionKey();
      if (location.href === lastHref) return;
      lastHref = location.href;
      pendingShownAt = 0;                 // 路由变了，允许同一份待保存记录再提示一次
      if (uiState === 'save' || uiSaveHold) {
        // AJAX/单页登录常在这里改 URL：不能连带清掉保存提示，重新呈现即可（v1.2.2）。
        setTimeout(maybePromptSave, 400);
      } else {
        uiHide();
      }
      setTimeout(autoFill, 600);
    }, 1500);

    // 新标签页打开时先静默复用同浏览器的解锁状态，避免一进来显示灰钥匙（v1.2.3）。
    if (!(vault && vault.state === 'unlocked')) {
      setTimeout(function () { adoptForeignSession(); }, 0);
    }
    setTimeout(autoFill, 300);
    setTimeout(autoFill, 1800);
    setTimeout(watchForLoginForm, 2500);     // 懒加载或浮层登录表单的兜底识别
    // 页面一跳转就先把上一页留下的保存提示接上（v1.2.1：document-end 注入 + 立即恢复），
    // 900ms 的那次兜底用于首次会话复用还没完成的场景。
    appearPending();
    setTimeout(appearPending, 900);
    setTimeout(checkUpdate, 4000);           // 版本自检：每分钟最多一次，失败静默；发现新版本弹常驻浮条
    watchSession();                          // 其他标签页解锁后自动复用
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
