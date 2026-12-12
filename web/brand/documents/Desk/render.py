"""Create a flat review PDF using a template and local JSON data."""
import fitz, json,sys
from pathlib import Path
base=Path(__file__).resolve().parent
font=fitz.Font(fontfile=str(base/'R.ttf'))
ink=tuple(i/255 for i in (39,36,31))
def place(p,f,value):
 if not value:return
 x,y,w,h=f['box'];s=f['size']
 if not isinstance(value,str):raise ValueError('Expected a string for '+f['id'])
 if any(not font.has_glyph(ord(a)) for a in value if a!='\n'):raise ValueError('Unsupported character in '+f['id'])
 measure=lambda t:font.text_length(t,fontsize=s)
 lines=[]
 for para in value.split('\n'):
  line=''
  for word in para.split():
   if measure(word)>w-3:raise ValueError('Word too wide in '+f['id'])
   if measure((line+' '+word).strip())>w-3:lines.append(line);line=''
   line=(line+' '+word).strip()
  lines.append(line)
 if (len(lines)-1)*s*1.32+s*1.15>h:raise ValueError('Too much copy in '+f['id'])
 p.insert_font(fontname='SG',fontfile=str(base/'R.ttf'))
 for i,l in enumerate(lines):
  p.insert_text((x+w-measure(l)-2 if f['right'] else x+1,y+s+i*s*1.32),l,fontname='SG',fontsize=s,color=ink)
def visual(p,area,path):
 r=fitz.Rect(area)
 a=fitz.Pixmap(str(path))
 if abs((a.width/a.height)/(r.width/r.height)-1)>.015:raise ValueError('Supply a 16:9 visual')
 p.draw_rect(r,color=None,fill=(1,1,1))
 p.insert_image(r,pixmap=a)
def render(key,data,out,image=None):
 t=json.loads((base/'catalogue.json').read_text())[key]
 if set(data)-set(t['fields']):raise ValueError('Unknown fields '+str(set(data)-set(t['fields'])))
 if Path(out).exists():raise FileExistsError(out)
 doc=fitz.open(base.parent/'PDF'/t['file']);p=doc[0]
 for widget in list(p.widgets()):p.delete_widget(widget)
 if 'image' in t:
  if not image:raise ValueError('Supply a 16:9 image path')
  visual(p,t['image'],image)
 for k,v in data.items():place(p,t['fields'][k],v)
 doc.save(out,garbage=4,deflate=True)
if __name__=='__main__':render(sys.argv[1],json.loads(Path(sys.argv[2]).read_text()),sys.argv[3],*sys.argv[4:])
