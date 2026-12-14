// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/keydock.user.js 与 userscript/vendor/noble/
// ==== 来源：userscript/vendor/noble/noble.bundle.js ====
/*! KDNoble bundle | @noble/hashes 1.8.0 & @noble/ciphers 1.3.0 | MIT License | https://github.com/paulmillr/noble-hashes , noble-ciphers */
var KDNoble=(()=>{var tt=Object.defineProperty;var vt=Object.getOwnPropertyDescriptor;var Ft=Object.getOwnPropertyNames;var Dt=Object.prototype.hasOwnProperty;var Vt=(t,e)=>{for(var n in e)tt(t,n,{get:e[n],enumerable:!0})},Mt=(t,e,n,o)=>{if(e&&typeof e=="object"||typeof e=="function")for(let r of Ft(e))!Dt.call(t,r)&&r!==n&&tt(t,r,{get:()=>e[r],enumerable:!(o=vt(e,r))||o.enumerable});return t};var Wt=t=>Mt(tt({},"__esModule",{value:!0}),t);var ae={};Vt(ae,{gcm:()=>Tt,hkdf:()=>mt,hmac:()=>T,pbkdf2:()=>xt,sha256:()=>yt});function Gt(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function S(t){if(!Number.isSafeInteger(t)||t<0)throw new Error("positive integer expected, got "+t)}function O(t,...e){if(!Gt(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("Uint8Array expected of length "+e+", got length="+t.length)}function K(t){if(typeof t!="function"||typeof t.create!="function")throw new Error("Hash should be wrapped by utils.createHasher");S(t.outputLen),S(t.blockLen)}function V(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)throw new Error("Hash#digest() has already been called")}function ut(t,e){O(t);let n=e.outputLen;if(t.length<n)throw new Error("digestInto() expects output buffer of length at least "+n)}function L(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function M(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}function E(t,e){return t<<32-e|t>>>e}function lt(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function C(t){return typeof t=="string"&&(t=lt(t)),O(t),t}function et(t){return typeof t=="string"&&(t=lt(t)),O(t),t}function dt(t,e){if(e!==void 0&&{}.toString.call(e)!=="[object Object]")throw new Error("options should be object or undefined");return Object.assign(t,e)}var D=class{};function pt(t){let e=o=>t().update(C(o)).digest(),n=t();return e.outputLen=n.outputLen,e.blockLen=n.blockLen,e.create=()=>t(),e}var R=class extends D{constructor(e,n){super(),this.finished=!1,this.destroyed=!1,K(e);let o=C(n);if(this.iHash=e.create(),typeof this.iHash.update!="function")throw new Error("Expected instance of class which extends utils.Hash");this.blockLen=this.iHash.blockLen,this.outputLen=this.iHash.outputLen;let r=this.blockLen,s=new Uint8Array(r);s.set(o.length>r?e.create().update(o).digest():o);for(let c=0;c<s.length;c++)s[c]^=54;this.iHash.update(s),this.oHash=e.create();for(let c=0;c<s.length;c++)s[c]^=106;this.oHash.update(s),L(s)}update(e){return V(this),this.iHash.update(e),this}digestInto(e){V(this),O(e,this.outputLen),this.finished=!0,this.iHash.digestInto(e),this.oHash.update(e),this.oHash.digestInto(e),this.destroy()}digest(){let e=new Uint8Array(this.oHash.outputLen);return this.digestInto(e),e}_cloneInto(e){e||(e=Object.create(Object.getPrototypeOf(this),{}));let{oHash:n,iHash:o,finished:r,destroyed:s,blockLen:c,outputLen:i}=this;return e=e,e.finished=r,e.destroyed=s,e.blockLen=c,e.outputLen=i,e.oHash=n._cloneInto(e.oHash),e.iHash=o._cloneInto(e.iHash),e}clone(){return this._cloneInto()}destroy(){this.destroyed=!0,this.oHash.destroy(),this.iHash.destroy()}},T=(t,e,n)=>new R(t,e).update(n).digest();T.create=(t,e)=>new R(t,e);function Pt(t,e,n,o){K(t);let r=dt({dkLen:32,asyncTick:10},o),{c:s,dkLen:c,asyncTick:i}=r;if(S(s),S(c),S(i),s<1)throw new Error("iterations (c) should be >= 1");let f=et(e),h=et(n),u=new Uint8Array(c),a=T.create(t,f),l=a._cloneInto().update(h);return{c:s,dkLen:c,asyncTick:i,DK:u,PRF:a,PRFSalt:l}}function Nt(t,e,n,o,r){return t.destroy(),e.destroy(),o&&o.destroy(),L(r),n}function xt(t,e,n,o){let{c:r,dkLen:s,DK:c,PRF:i,PRFSalt:f}=Pt(t,e,n,o),h,u=new Uint8Array(4),a=M(u),l=new Uint8Array(i.outputLen);for(let d=1,p=0;p<s;d++,p+=i.outputLen){let x=c.subarray(p,p+i.outputLen);a.setInt32(0,d,!1),(h=f._cloneInto(h)).update(u).digestInto(l),x.set(l.subarray(0,x.length));for(let w=1;w<r;w++){i._cloneInto(h).update(l).digestInto(l);for(let g=0;g<x.length;g++)x[g]^=l[g]}}return Nt(i,f,c,h,l)}function zt(t,e,n,o){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,n,o);let r=BigInt(32),s=BigInt(4294967295),c=Number(n>>r&s),i=Number(n&s),f=o?4:0,h=o?0:4;t.setUint32(e+f,c,o),t.setUint32(e+h,i,o)}function bt(t,e,n){return t&e^~t&n}function gt(t,e,n){return t&e^t&n^e&n}var Z=class extends D{constructor(e,n,o,r){super(),this.finished=!1,this.length=0,this.pos=0,this.destroyed=!1,this.blockLen=e,this.outputLen=n,this.padOffset=o,this.isLE=r,this.buffer=new Uint8Array(e),this.view=M(this.buffer)}update(e){V(this),e=C(e),O(e);let{view:n,buffer:o,blockLen:r}=this,s=e.length;for(let c=0;c<s;){let i=Math.min(r-this.pos,s-c);if(i===r){let f=M(e);for(;r<=s-c;c+=r)this.process(f,c);continue}o.set(e.subarray(c,c+i),this.pos),this.pos+=i,c+=i,this.pos===r&&(this.process(n,0),this.pos=0)}return this.length+=e.length,this.roundClean(),this}digestInto(e){V(this),ut(e,this),this.finished=!0;let{buffer:n,view:o,blockLen:r,isLE:s}=this,{pos:c}=this;n[c++]=128,L(this.buffer.subarray(c)),this.padOffset>r-c&&(this.process(o,0),c=0);for(let a=c;a<r;a++)n[a]=0;zt(o,r-8,BigInt(this.length*8),s),this.process(o,0);let i=M(e),f=this.outputLen;if(f%4)throw new Error("_sha2: outputLen should be aligned to 32bit");let h=f/4,u=this.get();if(h>u.length)throw new Error("_sha2: outputLen bigger than state");for(let a=0;a<h;a++)i.setUint32(4*a,u[a],s)}digest(){let{buffer:e,outputLen:n}=this;this.digestInto(e);let o=e.slice(0,n);return this.destroy(),o}_cloneInto(e){e||(e=new this.constructor),e.set(...this.get());let{blockLen:n,buffer:o,length:r,finished:s,destroyed:c,pos:i}=this;return e.destroyed=c,e.finished=s,e.length=r,e.pos=i,r%n&&e.buffer.set(o),e}clone(){return this._cloneInto()}},_=Uint32Array.from([1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,528734635,1541459225]);var jt=Uint32Array.from([1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298]),k=new Uint32Array(64),nt=class extends Z{constructor(e=32){super(64,e,8,!1),this.A=_[0]|0,this.B=_[1]|0,this.C=_[2]|0,this.D=_[3]|0,this.E=_[4]|0,this.F=_[5]|0,this.G=_[6]|0,this.H=_[7]|0}get(){let{A:e,B:n,C:o,D:r,E:s,F:c,G:i,H:f}=this;return[e,n,o,r,s,c,i,f]}set(e,n,o,r,s,c,i,f){this.A=e|0,this.B=n|0,this.C=o|0,this.D=r|0,this.E=s|0,this.F=c|0,this.G=i|0,this.H=f|0}process(e,n){for(let a=0;a<16;a++,n+=4)k[a]=e.getUint32(n,!1);for(let a=16;a<64;a++){let l=k[a-15],d=k[a-2],p=E(l,7)^E(l,18)^l>>>3,x=E(d,17)^E(d,19)^d>>>10;k[a]=x+k[a-7]+p+k[a-16]|0}let{A:o,B:r,C:s,D:c,E:i,F:f,G:h,H:u}=this;for(let a=0;a<64;a++){let l=E(i,6)^E(i,11)^E(i,25),d=u+l+bt(i,f,h)+jt[a]+k[a]|0,x=(E(o,2)^E(o,13)^E(o,22))+gt(o,r,s)|0;u=h,h=f,f=i,i=c+d|0,c=s,s=r,r=o,o=d+x|0}o=o+this.A|0,r=r+this.B|0,s=s+this.C|0,c=c+this.D|0,i=i+this.E|0,f=f+this.F|0,h=h+this.G|0,u=u+this.H|0,this.set(o,r,s,c,i,f,h,u)}roundClean(){L(k)}destroy(){this.set(0,0,0,0,0,0,0,0),L(this.buffer)}};var yt=pt(()=>new nt);function Rt(t,e,n){return K(t),n===void 0&&(n=new Uint8Array(t.outputLen)),T(t,C(n),C(e))}var ot=Uint8Array.from([0]),wt=Uint8Array.of();function Zt(t,e,n,o=32){K(t),S(o);let r=t.outputLen;if(o>255*r)throw new Error("Length should be <= 255*HashLen");let s=Math.ceil(o/r);n===void 0&&(n=wt);let c=new Uint8Array(s*r),i=T.create(t,e),f=i._cloneInto(),h=new Uint8Array(i.outputLen);for(let u=0;u<s;u++)ot[0]=u+1,f.update(u===0?wt:h).update(n).update(ot).digestInto(h),c.set(h,r*u),i._cloneInto(f);return i.destroy(),f.destroy(),L(h,ot),c.slice(0,o)}var mt=(t,e,n,o,r)=>Zt(t,Rt(t,e,n),o,r);function At(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function Yt(t){if(typeof t!="boolean")throw new Error(`boolean expected, not ${t}`)}function y(t,...e){if(!At(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("Uint8Array expected of length "+e+", got length="+t.length)}function N(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)throw new Error("Hash#digest() has already been called")}function rt(t,e){y(t);let n=e.outputLen;if(t.length<n)throw new Error("digestInto() expects output buffer of length at least "+n)}function Lt(t){return new Uint8Array(t.buffer,t.byteOffset,t.byteLength)}function B(t){return new Uint32Array(t.buffer,t.byteOffset,Math.floor(t.byteLength/4))}function U(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function W(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}var qt=new Uint8Array(new Uint32Array([287454020]).buffer)[0]===68;function Jt(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function G(t){if(typeof t=="string")t=Jt(t);else if(At(t))t=v(t);else throw new Error("Uint8Array expected, got "+typeof t);return t}function Et(t,e){if(t.length!==e.length)return!1;let n=0;for(let o=0;o<t.length;o++)n|=t[o]^e[o];return n===0}var Bt=(t,e)=>{function n(o,...r){if(y(o),!qt)throw new Error("Non little-endian hardware is not yet supported");if(t.nonceLength!==void 0){let u=r[0];if(!u)throw new Error("nonce / iv required");t.varSizeNonce?y(u):y(u,t.nonceLength)}let s=t.tagLength;s&&r[1]!==void 0&&y(r[1]);let c=e(o,...r),i=(u,a)=>{if(a!==void 0){if(u!==2)throw new Error("cipher output not supported");y(a)}},f=!1;return{encrypt(u,a){if(f)throw new Error("cannot encrypt() twice with same key + nonce");return f=!0,y(u),i(c.encrypt.length,a),c.encrypt(u,a)},decrypt(u,a){if(y(u),s&&u.length<s)throw new Error("invalid ciphertext length: smaller than tagLength="+s);return i(c.decrypt.length,a),c.decrypt(u,a)}}}return Object.assign(n,t),n};function Ut(t,e,n=!0){if(e===void 0)return new Uint8Array(t);if(e.length!==t)throw new Error("invalid output length, expected "+t+", got: "+e.length);if(n&&!z(e))throw new Error("invalid output, must be aligned");return e}function Y(t,e,n,o){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,n,o);let r=BigInt(32),s=BigInt(4294967295),c=Number(n>>r&s),i=Number(n&s),f=o?4:0,h=o?0:4;t.setUint32(e+f,c,o),t.setUint32(e+h,i,o)}function Ht(t,e,n){Yt(n);let o=new Uint8Array(16),r=W(o);return Y(r,0,BigInt(e),n),Y(r,8,BigInt(t),n),o}function z(t){return t.byteOffset%4===0}function v(t){return Uint8Array.from(t)}var I=16,ct=new Uint8Array(16),H=B(ct),Xt=225,$t=(t,e,n,o)=>{let r=o&1;return{s3:n<<31|o>>>1,s2:e<<31|n>>>1,s1:t<<31|e>>>1,s0:t>>>1^Xt<<24&-(r&1)}},m=t=>(t>>>0&255)<<24|(t>>>8&255)<<16|(t>>>16&255)<<8|t>>>24&255|0;function Qt(t){t.reverse();let e=t[15]&1,n=0;for(let o=0;o<t.length;o++){let r=t[o];t[o]=r>>>1|n,n=(r&1)<<7}return t[0]^=-e&225,t}var te=t=>t>64*1024?8:t>1024?4:2,q=class{constructor(e,n){this.blockLen=I,this.outputLen=I,this.s0=0,this.s1=0,this.s2=0,this.s3=0,this.finished=!1,e=G(e),y(e,16);let o=W(e),r=o.getUint32(0,!1),s=o.getUint32(4,!1),c=o.getUint32(8,!1),i=o.getUint32(12,!1),f=[];for(let p=0;p<128;p++)f.push({s0:m(r),s1:m(s),s2:m(c),s3:m(i)}),{s0:r,s1:s,s2:c,s3:i}=$t(r,s,c,i);let h=te(n||1024);if(![1,2,4,8].includes(h))throw new Error("ghash: invalid window size, expected 2, 4 or 8");this.W=h;let a=128/h,l=this.windowSize=2**h,d=[];for(let p=0;p<a;p++)for(let x=0;x<l;x++){let w=0,g=0,b=0,F=0;for(let A=0;A<h;A++){if(!(x>>>h-A-1&1))continue;let{s0:Q,s1:kt,s2:Ot,s3:Kt}=f[h*p+A];w^=Q,g^=kt,b^=Ot,F^=Kt}d.push({s0:w,s1:g,s2:b,s3:F})}this.t=d}_updateBlock(e,n,o,r){e^=this.s0,n^=this.s1,o^=this.s2,r^=this.s3;let{W:s,t:c,windowSize:i}=this,f=0,h=0,u=0,a=0,l=(1<<s)-1,d=0;for(let p of[e,n,o,r])for(let x=0;x<4;x++){let w=p>>>8*x&255;for(let g=8/s-1;g>=0;g--){let b=w>>>s*g&l,{s0:F,s1:A,s2:P,s3:Q}=c[d*i+b];f^=F,h^=A,u^=P,a^=Q,d+=1}}this.s0=f,this.s1=h,this.s2=u,this.s3=a}update(e){N(this),e=G(e),y(e);let n=B(e),o=Math.floor(e.length/I),r=e.length%I;for(let s=0;s<o;s++)this._updateBlock(n[s*4+0],n[s*4+1],n[s*4+2],n[s*4+3]);return r&&(ct.set(e.subarray(o*I)),this._updateBlock(H[0],H[1],H[2],H[3]),U(H)),this}destroy(){let{t:e}=this;for(let n of e)n.s0=0,n.s1=0,n.s2=0,n.s3=0}digestInto(e){N(this),rt(e,this),this.finished=!0;let{s0:n,s1:o,s2:r,s3:s}=this,c=B(e);return c[0]=n,c[1]=o,c[2]=r,c[3]=s,e}digest(){let e=new Uint8Array(I);return this.digestInto(e),this.destroy(),e}},st=class extends q{constructor(e,n){e=G(e),y(e);let o=Qt(v(e));super(o,n),U(o)}update(e){e=G(e),N(this);let n=B(e),o=e.length%I,r=Math.floor(e.length/I);for(let s=0;s<r;s++)this._updateBlock(m(n[s*4+3]),m(n[s*4+2]),m(n[s*4+1]),m(n[s*4+0]));return o&&(ct.set(e.subarray(r*I)),this._updateBlock(m(H[3]),m(H[2]),m(H[1]),m(H[0])),U(H)),this}digestInto(e){N(this),rt(e,this),this.finished=!0;let{s0:n,s1:o,s2:r,s3:s}=this,c=B(e);return c[0]=n,c[1]=o,c[2]=r,c[3]=s,e.reverse()}};function _t(t){let e=(o,r)=>t(r,o.length).update(G(o)).digest(),n=t(new Uint8Array(16),0);return e.outputLen=n.outputLen,e.blockLen=n.blockLen,e.create=(o,r)=>t(o,r),e}var it=_t((t,e)=>new q(t,e)),ee=_t((t,e)=>new st(t,e));var ht=16,ne=4,J=new Uint8Array(ht),oe=283;function at(t){return t<<1^oe&-(t>>7)}function It(t,e){let n=0;for(;e>0;e>>=1)n^=t&-(e&1),t=at(t);return n}var re=(()=>{let t=new Uint8Array(256);for(let n=0,o=1;n<256;n++,o^=at(o))t[n]=o;let e=new Uint8Array(256);e[0]=99;for(let n=0;n<255;n++){let o=t[255-n];o|=o<<8,e[t[n]]=(o^o>>4^o>>5^o>>6^o>>7^99)&255}return U(t),e})();var se=t=>t<<24|t>>>8,ft=t=>t<<8|t>>>24;function ce(t,e){if(t.length!==256)throw new Error("Wrong sbox length");let n=new Uint32Array(256).map((h,u)=>e(t[u])),o=n.map(ft),r=o.map(ft),s=r.map(ft),c=new Uint32Array(256*256),i=new Uint32Array(256*256),f=new Uint16Array(256*256);for(let h=0;h<256;h++)for(let u=0;u<256;u++){let a=h*256+u;c[a]=n[h]^o[u],i[a]=r[h]^s[u],f[a]=t[h]<<8|t[u]}return{sbox:t,sbox2:f,T0:n,T1:o,T2:r,T3:s,T01:c,T23:i}}var Ct=ce(re,t=>It(t,3)<<24|t<<16|t<<8|It(t,2));var ie=(()=>{let t=new Uint8Array(16);for(let e=0,n=1;e<16;e++,n=at(n))t[e]=n;return t})();function fe(t){y(t);let e=t.length;if(![16,24,32].includes(e))throw new Error("aes: invalid key size, should be 16, 24 or 32, got "+e);let{sbox2:n}=Ct,o=[];z(t)||o.push(t=v(t));let r=B(t),s=r.length,c=f=>j(n,f,f,f,f),i=new Uint32Array(e+28);i.set(r);for(let f=s;f<i.length;f++){let h=i[f-1];f%s===0?h=c(se(h))^ie[f/s-1]:s>6&&f%s===4&&(h=c(h)),i[f]=i[f-s]^h}return U(...o),i}function X(t,e,n,o,r,s){return t[n<<8&65280|o>>>8&255]^e[r>>>8&65280|s>>>24&255]}function j(t,e,n,o,r){return t[e&255|n&65280]|t[o>>>16&255|r>>>16&65280]<<16}function St(t,e,n,o,r){let{sbox2:s,T01:c,T23:i}=Ct,f=0;e^=t[f++],n^=t[f++],o^=t[f++],r^=t[f++];let h=t.length/4-2;for(let p=0;p<h;p++){let x=t[f++]^X(c,i,e,n,o,r),w=t[f++]^X(c,i,n,o,r,e),g=t[f++]^X(c,i,o,r,e,n),b=t[f++]^X(c,i,r,e,n,o);e=x,n=w,o=g,r=b}let u=t[f++]^j(s,e,n,o,r),a=t[f++]^j(s,n,o,r,e),l=t[f++]^j(s,o,r,e,n),d=t[f++]^j(s,r,e,n,o);return{s0:u,s1:a,s2:l,s3:d}}function $(t,e,n,o,r){y(n,ht),y(o),r=Ut(o.length,r);let s=n,c=B(s),i=W(s),f=B(o),h=B(r),u=e?0:12,a=o.length,l=i.getUint32(u,e),{s0:d,s1:p,s2:x,s3:w}=St(t,c[0],c[1],c[2],c[3]);for(let b=0;b+4<=f.length;b+=4)h[b+0]=f[b+0]^d,h[b+1]=f[b+1]^p,h[b+2]=f[b+2]^x,h[b+3]=f[b+3]^w,l=l+1>>>0,i.setUint32(u,l,e),{s0:d,s1:p,s2:x,s3:w}=St(t,c[0],c[1],c[2],c[3]);let g=ht*Math.floor(f.length/ne);if(g<a){let b=new Uint32Array([d,p,x,w]),F=Lt(b);for(let A=g,P=0;A<a;A++,P++)r[A]=o[A]^F[P];U(b)}return r}function he(t,e,n,o,r){let s=r?r.length:0,c=t.create(n,o.length+s);r&&c.update(r);let i=Ht(8*o.length,8*s,e);c.update(o),c.update(i);let f=c.digest();return U(i),f}var Tt=Bt({blockSize:16,nonceLength:12,tagLength:16,varSizeNonce:!0},function(e,n,o){if(n.length<8)throw new Error("aes/gcm: invalid nonce length");let r=16;function s(i,f,h){let u=he(it,!1,i,h,o);for(let a=0;a<f.length;a++)u[a]^=f[a];return u}function c(){let i=fe(e),f=J.slice(),h=J.slice();if($(i,!1,h,h,f),n.length===12)h.set(n);else{let a=J.slice(),l=W(a);Y(l,8,BigInt(n.length*8),!1);let d=it.create(f).update(n).update(a);d.digestInto(h),d.destroy()}let u=$(i,!1,h,J);return{xk:i,authKey:f,counter:h,tagMask:u}}return{encrypt(i){let{xk:f,authKey:h,counter:u,tagMask:a}=c(),l=new Uint8Array(i.length+r),d=[f,h,u,a];z(i)||d.push(i=v(i)),$(f,!1,u,i,l.subarray(0,i.length));let p=s(h,a,l.subarray(0,l.length-r));return d.push(p),l.set(p,i.length),U(...d),l},decrypt(i){let{xk:f,authKey:h,counter:u,tagMask:a}=c(),l=[f,h,a,u];z(i)||l.push(i=v(i));let d=i.subarray(0,-r),p=i.subarray(-r),x=s(h,a,d);if(l.push(x),!Et(x,p))throw new Error("aes/gcm: invalid ghash tag");let w=$(f,!1,u,d);return U(...l),w}}});return Wt(ae);})();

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

