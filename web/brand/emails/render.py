"""Local rendering only. No sending or account actions."""
import re,json,html
from pathlib import Path
from urllib.parse import urlsplit
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import make_msgid
root=Path(__file__).resolve().parent
catalogue=json.loads((root/'catalogue.json').read_text())
token=re.compile(r'{{([a-z_]+)}}')
def render(key,data,allowed_hosts=()):
 t=catalogue[key]
 if set(t['fields'])!=set(data):raise ValueError('Supply exactly the fields in catalogue.json')
 for k,v in data.items():
  if not isinstance(v,str) or not v.strip() or any(ord(c)<32 for c in v):raise ValueError('Invalid '+k)
  if k=='attachment_name' and not re.fullmatch(r'[^/\\]{1,120}\.pdf',v,re.I):raise ValueError('Expected a PDF filename')
  if k=='action_url':
   url=urlsplit(v)
   if url.scheme!='https' or url.hostname not in allowed_hosts or url.netloc!=url.hostname or '\\' in v or re.search(r'\s',v):raise ValueError('Unapproved action URL')
  if k=='otp' and not re.fullmatch('[0-9]{6}',v):raise ValueError('Expected a six-digit string')
 def sub(s,rich=False):return token.sub(lambda m:html.escape(data[m[1]],quote=True) if rich else data[m[1]],s)
 return (sub(t['subject']),sub((root/'templates'/(key+'.txt')).read_text()),sub((root/'templates'/(key+'.html')).read_text(),True))
def compose(key,data,recipient,from_address,allowed_hosts=(),pdf=None):
 from email.headerregistry import Address
 subject,plain,rich=render(key,data,allowed_hosts)
 t=catalogue[key]
 if bool(pdf)!=bool(t.get('pdf')):raise ValueError('Check PDF requirement')
 m=EmailMessage(policy=SMTP);m['Subject']=subject;m['To']=Address(addr_spec=recipient);m['From']=Address(display_name='own. Interior Design' if pdf else 'own. Studio Desk',addr_spec=from_address)
 cid=make_msgid()
 m.set_content(plain);m.add_alternative(rich.replace('cid:own-logo', 'cid:'+cid[1:-1]),subtype='html')
 m.get_payload()[1].add_related((root/'assets/own.png').read_bytes(),maintype='image',subtype='png',cid=cid,disposition='inline')
 if pdf:
  if not pdf.startswith(b'%PDF-'):raise ValueError('Expected PDF bytes')
  m.add_attachment(pdf,maintype='application',subtype='pdf',filename=data['attachment_name'])
 return m
