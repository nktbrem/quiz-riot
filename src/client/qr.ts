// Fixed QR Model 2, version 4-L, byte mode, mask 0.
// Version 4-L: 80 data codewords, 20 Reed–Solomon parity codewords, one block.
// Fits a short LAN URL without network requests or external QR assets.
export function qrMatrix(url: string): boolean[][] {
  const data = [...new TextEncoder().encode(url)];
  if (data.length > 78) throw new Error('URL too long for QR v4-L');
  const bits: number[] = [];
  const append = (v:number,n:number) => { for(let i=n-1;i>=0;i--) bits.push((v>>>i)&1); };
  append(4,4); append(data.length,8);
  data.forEach(v=>append(v,8));
  append(0,Math.min(4,640-bits.length));
  while (bits.length%8) bits.push(0);
  const bytes:number[] = [];
  for(let i=0;i<bits.length;i+=8) bytes.push(bits.slice(i,i+8).reduce((a,b)=>(a<<1)|b,0));
  for(let i=0;bytes.length<80;i++) bytes.push(i%2===0?0xec:0x11);
  const multiply = (a:number,b:number) => {
    let v=0; for(let i=0;i<8;i++){if(b&1)v^=a;b>>>=1;a<<=1;if(a&256)a^=0x11d;} return v;
  };
  let generator = [1], root=1;
  for(let i=0;i<20;i++) {
    const next = new Array(generator.length+1).fill(0);
    generator.forEach((g,j)=>{next[j]^=g;next[j+1]^=multiply(g,root);});
    generator=next;root=multiply(root,2);
  }
  const remainder = [...bytes,...new Array(20).fill(0)];
  for(let i=0;i<80;i++) {
    const coef=remainder[i];
    for(let j=0;j<generator.length;j++) remainder[i+j]^=multiply(generator[j],coef);
  }
  const stream=[...bytes,...remainder.slice(80)].flatMap(b=>Array.from({length:8},(_,i)=>(b>>>(7-i))&1));
  const size=33;
  const modules=Array.from({length:size},()=>new Array<boolean>(size).fill(false));
  const reserved=Array.from({length:size},()=>new Array<boolean>(size).fill(false));
  const put=(x:number,y:number,d:boolean)=>{
    if(x>=0&&y>=0&&x<size&&y<size){modules[y][x]=d;reserved[y][x]=true;}
  };
  // Finder patterns and their white separators.
  for(const [cx,cy] of [[3,3],[size-4,3],[3,size-4]]) {
    for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
      const d=Math.max(Math.abs(dx),Math.abs(dy));put(cx+dx,cy+dy,d!==2&&d!==4);
    }
  }
  for(let i=8;i<size-8;i++){put(i,6,i%2===0);put(6,i,i%2===0);}
  // Single alignment at (26,26); other centres overlap finder patterns.
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)
    put(26+dx,26+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
  // Format bits for L/mask 0 = 0x77c4, little-endian placement.
  const format=0x77c4;
  const bit=(i:number)=>((format>>>i)&1)!==0;
  for(let i=0;i<6;i++)put(8,i,bit(i));
  put(8,7,bit(6));put(8,8,bit(7));put(7,8,bit(8));
  for(let i=9;i<15;i++)put(14-i,8,bit(i));
  for(let i=0;i<8;i++)put(size-1-i,8,bit(i));
  for(let i=8;i<15;i++)put(8,size-15+i,bit(i));
  put(8,size-8,true);
  let index=0,up=true;
  for(let right=size-1;right>=1;right-=2){
    if(right===6)right=5;
    for(let vert=0;vert<size;vert++){
      const y=up?size-1-vert:vert;
      for(let offset=0;offset<2;offset++){
        const x=right-offset;
        if(!reserved[y][x]){
          modules[y][x]=Boolean((stream[index++]??0)^Number((x+y)%2===0));
        }
      }
    }
    up=!up;
  }
  if(index!==807)throw new Error('QR layout invariant');
  return modules;
}
