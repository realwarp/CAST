# Builds the DERIVED corpus files (docs/eval/corpus-manifest.json lists each one).
# A derived file is a real public document plus ONE small edit, so labelled
# fields exist for checks that no safe real source covers. Nothing here is
# uploaded anywhere; inputs and outputs stay under the scratch folder.
#
#   pwsh docs/eval/derive.ps1 -Root <HOME>\.kiro\crew\scratch\real-eval
param([Parameter(Mandatory)][string]$Root)
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = Join-Path $Root 'corpus'
$out = Join-Path $Root 'derived'
New-Item -ItemType Directory -Force $out | Out-Null

function Edit-Docx([string]$base, [string]$dst, [string]$paragraph, [string]$company) {
  Copy-Item (Join-Path $src $base) (Join-Path $out $dst) -Force
  $zip = [System.IO.Compression.ZipFile]::Open((Join-Path $out $dst), 'Update')
  try {
    if ($paragraph) {
      $e = $zip.GetEntry('word/document.xml')
      $r = New-Object System.IO.StreamReader($e.Open(), [Text.Encoding]::UTF8); $xml = $r.ReadToEnd(); $r.Close()
      $i = $xml.IndexOf('<w:body>')
      if ($i -lt 0) { throw "no <w:body> in $base" }
      $p = '<w:p><w:r><w:t xml:space="preserve">' + $paragraph + '</w:t></w:r></w:p>'
      $xml = $xml.Insert($i + 8, $p)
      $e.Delete()
      $n = $zip.CreateEntry('word/document.xml')
      $w = New-Object System.IO.StreamWriter($n.Open(), (New-Object Text.UTF8Encoding($false))); $w.Write($xml); $w.Close()
    }
    if ($company) {
      $e = $zip.GetEntry('docProps/app.xml')
      if (-not $e) { throw "no docProps/app.xml in $base" }
      $r = New-Object System.IO.StreamReader($e.Open(), [Text.Encoding]::UTF8); $xml = $r.ReadToEnd(); $r.Close()
      # handles <Company/>, <Company>x</Company> and the ap: prefixed forms
      if ($xml -match '<(ap:)?Company>.*?</(ap:)?Company>') { $xml = $xml -replace '<((?:ap:)?)Company>.*?</(?:ap:)?Company>', ('<$1Company>' + $company + '</$1Company>') }
      elseif ($xml -match '<(ap:)?Company\s*/>') { $xml = $xml -replace '<((?:ap:)?)Company\s*/>', ('<$1Company>' + $company + '</$1Company>') }
      else { throw "no Company element in $base" }
      $e.Delete()
      $n = $zip.CreateEntry('docProps/app.xml')
      $w = New-Object System.IO.StreamWriter($n.Open(), (New-Object Text.UTF8Encoding($false))); $w.Write($xml); $w.Close()
    }
  } finally { $zip.Dispose() }
}

$A = 'report-documentation-page.docx'
$B = 'bduk-schedule-5.2-pricing.docx'
$C = 'mhra-serious-breach-form-v7.docx'
$D = 'midtier-schedule21-variation-form.docx'

Edit-Docx $A 'd1a.docx' 'Client: Northwind Traders Ltd.'
Edit-Docx $B 'd1b.docx' 'Client: Contoso Ltd'
Edit-Docx $B 'd1d.docx' 'Prepared for: northwind traders'
Edit-Docx $C 'd1e.docx' 'Customer: Northwind Traders Limited'
Edit-Docx $D 'd1f.docx' $null 'Contoso Ltd'
Edit-Docx $A 'd2a.docx' 'Project: Atlas Rebrand'
Edit-Docx $B 'd2b.docx' 'Project name: Borealis Website'
Edit-Docx $B 'd2c.docx' 'Project: Atlas Rebrand'
Edit-Docx $C 'd2d.docx' 'Project title: ATLAS REBRAND'
Edit-Docx $A 'd3a.docx' 'Deadline: 2026-11-03'
Edit-Docx $B 'd3b.docx' 'Due date: 10 November 2026'
Edit-Docx $C 'd3c.docx' 'Delivery date: November 3, 2026'
Edit-Docx $D 'd3d.docx' 'Deadline: 03/04/2026'
Edit-Docx $A 'd4a.docx' 'Email: anna.lee@northwind.example'
Edit-Docx $B 'd4b.docx' 'Contact email: sam@contoso.example'
Edit-Docx $C 'd4c.docx' 'E-mail: bo@northwind.example'
Edit-Docx $A 'd5a.docx' 'Phone: +44 20 7946 0958'
Edit-Docx $B 'd5b.docx' 'Tel: +44 20 7946 0111'
Edit-Docx $C 'd5c.docx' 'Telephone: 0044 20 7946 0958'
Edit-Docx $D 'd5d.docx' 'Mobile: 020 7946 0958'
Edit-Docx $A 'd6a.docx' 'Total: $1,200.00'
Edit-Docx $B 'd6b.docx' 'Grand total: $1,250.00'
Edit-Docx $C 'd6c.docx' 'Total due: $1,200.00'
Edit-Docx $D 'd6d.docx' ('Total: ' + [char]0x20AC + '1,200.00')

# Name-only derivations: byte-identical copies under a new name.
Copy-Item (Join-Path $src 'irs-fw4.pdf') (Join-Path $out 'tool.exe') -Force
Copy-Item (Join-Path $src 'purchase-order-terms.docx') (Join-Path $out 'notes') -Force

# One ZIP wrapping a real PDF (for the unusual-type rule).
$zipPath = Join-Path $out 'archive.zip'
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
$z = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
[void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, (Join-Path $src 'irs-fw9.pdf'), 'irs-fw9.pdf')
$z.Dispose()
Get-ChildItem $out | ForEach-Object { '{0,9} {1}' -f $_.Length, $_.Name }
