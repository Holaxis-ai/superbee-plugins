// Trusted layout code. The same inline art and stylesheet serve both guide and calculator.
const pear = `<svg class="pear" aria-hidden="true" viewBox="0 0 280 350" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="pear-skin" cx=".32" cy=".45" r=".72">
      <stop stop-color="#f8e995"/><stop offset=".52" stop-color="#e7c34e"/>
      <stop offset=".86" stop-color="#c69833"/><stop offset="1" stop-color="#977037"/>
    </radialGradient>
    <pattern id="pear-freckles" width="16" height="18" patternUnits="userSpaceOnUse" fill="#71461e" opacity=".55">
      <circle cx="4" cy="5" r=".8"/><circle cx="13" cy="11" r=".6"/><circle cx="7" cy="15" r=".45"/>
    </pattern>
    <path id="pear-fruit" d="M161 104C125 92 114 135 88 165C59 199 23 210 27 261C30 304 66 326 106 321C153 337 205 306 206 257C207 211 183 197 187 148Q191 108 161 104Z"/>
  </defs>
  <g stroke="#244e39" stroke-linejoin="round">
    <path fill="#336648" d="M166 71C144 15 77 55 39 30C64 80 111 112 166 71Z"/>
    <path fill="#1a503e" d="M174 62C211 34 257 75 253 142C238 120 175 126 174 62Z"/>
    <path stroke="#c6ca82" d="M164 71Q107 73 51 39M89 58L73 58M108 64L89 73M126 68L105 83M142 70L126 81M102 63L86 46M128 68L111 48M149 71L135 54M176 63Q222 68 249 131M199 69L214 63M215 80L232 78M228 94L244 95M192 67L203 88M211 77L221 103M227 93L233 111"/>
  </g>
  <use href="#pear-fruit" fill="url(#pear-skin)" stroke="#916830" stroke-width="1.4"/>
  <use href="#pear-fruit" fill="url(#pear-freckles)"/>
  <path stroke="#805320" stroke-width="1.4" fill="#765239" d="M155 111Q160 55 190 15L196 20Q166 49 160 111Z"/>
  <path stroke="#795528" stroke-linecap="round" d="M148 108Q157 115 169 109M98 319L108 317L115 322M104 321L107 314"/>
  <path stroke="#875526" opacity=".56" d="M181 135C179 202 199 210 199 249Q201 304 139 319M177 159C174 201 195 222 194 253Q192 294 157 308M177 198Q210 270 164 298M177 223Q197 259 172 288M34 244Q24 300 84 316M37 263Q39 296 72 309"/>
  <path stroke="#fff5b5" stroke-width="3" opacity=".65" d="M49 247C57 208 108 201 133 133M58 249Q60 232 83 216"/>
</svg>`;

export const style = `
*{box-sizing:border-box}
body{margin:auto;max-width:65rem;padding:1.3rem clamp(1rem,5vw,3rem);background:#fbf8ec;color:#143f34;font:1.2rem/1.55 Georgia,serif;overflow-wrap:anywhere}
a{color:#11604c;text-underline-offset:.18em;text-decoration-thickness:1px}
a:hover,summary:hover{color:#99451b}
nav,footer,aside,form,.estimate{font:500 .9rem/1.5 system-ui,sans-serif}
nav,footer,fieldset,label,aside{display:flex;align-items:center;justify-content:space-between;gap:.75rem}
nav{position:relative}
nav>a:first-child{font:bold clamp(1rem,5vw,1.55rem) Georgia,serif;letter-spacing:-.04em;text-decoration:none;color:inherit}
nav>a:first-child:before{content:"";display:inline-block;width:.85em;height:.58em;margin-right:.4em;border-radius:0 100%;background:#427157}
summary,button{cursor:pointer}
.panel{position:absolute;z-index:1;right:0;top:100%;background:#fffdf6;border:1px solid #c4c8ac;padding:.6rem 1.2rem}
.panel a{display:block;padding:.55rem 0}
[aria-current]{font-weight:bold}
fieldset,label,input{min-width:0;margin:0;border:0;padding:0}
label,input{flex:1}
input{font-size:1rem;background:#fffdf6;border:1px solid #92a697;border-radius:.25rem;padding:.55rem}
button,.estimate{border:none;background:#154d3e;color:white;border-radius:.25rem;padding:.68rem 1rem;font-weight:600}
.estimate{display:inline-block;text-decoration:none;margin-top:.8rem}
button:hover,.estimate:hover{background:#236856;color:white}
ol:empty{display:none}
li,[role=status]:not(:empty){margin-top:.75rem}
main,.calculator{border-top:1px solid #afbba4;margin-top:1.35rem;padding:clamp(2rem,5vw,3.5rem) 0}
.pear{float:right;width:31%;margin:0 1% 1rem 5%}
article{max-width:31em}
aside{justify-content:start;flex-wrap:wrap;gap:.4rem 1rem}
small{font-weight:bold;color:#874623;text-transform:uppercase;letter-spacing:.13em}
h1,h3{font-weight:400;letter-spacing:-.045em;line-height:1.07;margin:.4em 0}
h1{font-size:clamp(2.45rem,6vw,4.1rem);text-wrap:balance}
h3{font-size:1.75rem;letter-spacing:-.025em;margin-top:1.05em}
p{margin:.6em 0}
:target{text-decoration:underline #d8ae45;text-underline-offset:.15em}
.estimate+aside{margin-top:1.6rem}
footer{clear:both;border-top:1px solid #afbba4;padding:1.2rem 0}
.calculator main{padding:0;max-width:29rem;border:0;display:flow-root}
iframe{width:100%;height:15rem;border:0;border-radius:.4rem}
@media(min-width:55rem){
  body:has(>form){display:grid;grid-template-columns:1fr 23rem;column-gap:2rem;align-items:baseline}
  main,footer{grid-column:1/-1}
}
@media(width<55rem){
  form{margin-top:1.1rem}
  body{font-size:1.1rem}
  .pear{width:25%;margin:0 0 .5rem .65rem}
}
@media(width<26rem){aside:first-child small{flex-basis:100%}}
`;

function links(label, rows) {
  return rows.length ? `<aside aria-label="${label}"><small>${label}</small>${rows.map(row =>
    `<a href="${row.url}">${row.titleHtml}</a>`).join("")}</aside>` : "";
}

export function layout({ contentHtml, outline, backlinks }) {
  return {
    css: style,
    mainHtml: links("On this page", outline) + pear + contentHtml +
      '<a class="estimate" href="/basket/">Estimate your basket total →</a>' + links("Linked from", backlinks),
  };
}

export const calculator = `<nav><a href="/">Hawthorn Orchard</a><a href="/pages/prices/">← Basket prices</a></nav>
<div class="calculator">${pear}<h1>Basket calculator</h1><main>Opening…</main></div>`;
