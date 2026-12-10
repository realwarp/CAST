# Adds captions to the Flute scene clips and joins them into demo/cast-demo.mp4.
# Run from demo/flute-host after the scenes are exported to out/<scene>.mp4 (see demo/README.md).
param([string]$Out = "../cast-demo.mp4")
$ErrorActionPreference = "Stop"
$font = "C\:/Windows/Fonts/segoeui.ttf"
$fontB = "C\:/Windows/Fonts/segoeuib.ttf"
New-Item -ItemType Directory -Force scratch/cap | Out-Null
$enc = @("-c:v","libx264","-preset","medium","-crf","18","-pix_fmt","yuv420p","-r","30","-an")

# scene, caption lines; each caption = @(start, end, text)
$plan = @(
  @{ id="overview"; dur=9; caps=@(@{s=0.4;e=8.6;t="Overview: two synthetic deliveries, both NEEDS REVIEW.`nThe page says a verdict is a snapshot, not an approval."}) },
  @{ id="package-intel"; dur=16; caps=@(
      @{s=0.4;e=7.9;t="Package intelligence compares files with each other.`ncost-summary.docx names Contoso Ltd; proposal.docx names Northwind Traders."},
      @{s=8.1;e=15.6;t="Each finding cites both stated values and where they appear.`nThis one shows a recorded decision: Resolved, with the reviewer's reason."}) },
  @{ id="findings"; dur=8; caps=@(@{s=0.4;e=7.6;t="Findings still awaiting a decision, across deliveries.`nAurora Refresh has 1 left: the recipient mismatch."}) },
  @{ id="release-state"; dur=12; caps=@(
      @{s=0.4;e=6.4;t="Release decision: NEEDS REVIEW. 0 blocking conditions, 1 review item.`nA person must still decide the open finding."},
      @{s=6.6;e=11.6;t="The open item is the recipient mismatch, still unresolved."}) },
  @{ id="record-panel"; dur=8; caps=@(@{s=0.4;e=7.6;t="Release record panel: masked evidence by default.`n`"It records what CAST found. It does not approve release.`""}) },
  @{ id="record-html"; dur=10; caps=@(@{s=0.4;e=9.6;t="The exported record, opened as HTML: NEEDS REVIEW - NOT A RELEASE APPROVAL.`nEvidence is masked; package analysis is flagged incomplete."}) },
  @{ id="verify-output"; dur=10; caps=@(@{s=0.4;e=9.6;t="verify.mjs recomputes the record's digest and accepts it (exit code 0).`nThis catches accidental change only, not tampering. Real command output."}) }
)

function Esc($t) { return $t.Replace("\","\\").Replace("'","\'").Replace(":","\:").Replace("%","\%") }

$n = 0
$segs = @()
# title card
$title = "scratch/cap/title.mp4"
$tf = @(
 "drawtext=fontfile='$fontB':text='CAST':fontsize=120:fontcolor=0xece7dc:x=(w-tw)/2:y=330",
 "drawtext=fontfile='$font':text='Shape the handoff':fontsize=48:fontcolor=0xd8a44a:x=(w-tw)/2:y=480",
 "drawtext=fontfile='$font':text='A tour of the real CAST web app, rendered with Flute by Web Prodigies':fontsize=34:fontcolor=0xb7afa2:x=(w-tw)/2:y=620",
 "drawtext=fontfile='$font':text='Synthetic documents from @cast/synth. Scratch data. Everything ran locally.':fontsize=30:fontcolor=0x9c9586:x=(w-tw)/2:y=680",
 "fade=t=in:st=0:d=0.5,fade=t=out:st=3.5:d=0.5"
) -join ","
ffmpeg -y -v error -f lavfi -i "color=c=0x000000:s=1920x1080:d=4:r=30" -vf $tf @enc $title
$segs += $title

foreach ($p in $plan) {
  $src = "out/$($p.id).mp4"
  $filters = @()
  $i = 0
  foreach ($c in $p.caps) {
    $i++
    $tfile = "scratch/cap/$($p.id)-$i.txt"
    [IO.File]::WriteAllText($tfile, $c.t, (New-Object Text.UTF8Encoding($false)))
    $filters += "drawtext=fontfile='$font':textfile='$tfile':fontsize=40:fontcolor=white:line_spacing=12:box=1:boxcolor=black@0.85:boxborderw=20:x=(w-text_w)/2:y=h-text_h-50:enable='between(t,$($c.s),$($c.e))'"
  }
  $filters += "fade=t=in:st=0:d=0.4,fade=t=out:st=$($p.dur - 0.4):d=0.4"
  $out = "scratch/cap/$($p.id).mp4"
  ffmpeg -y -v error -i $src -vf ($filters -join ",") @enc $out
  $segs += $out
}

# end card
$end = "scratch/cap/end.mp4"
$ef = @(
 "drawtext=fontfile='$fontB':text='CAST checks and records. People decide.':fontsize=60:fontcolor=0xece7dc:x=(w-tw)/2:y=400",
 "drawtext=fontfile='$font':text='READY is a snapshot of what CAST found, never a guarantee.':fontsize=34:fontcolor=0xb7afa2:x=(w-tw)/2:y=500",
 "drawtext=fontfile='$font':text='All data in this video is synthetic.':fontsize=30:fontcolor=0x9c9586:x=(w-tw)/2:y=560",
 "fade=t=in:st=0:d=0.5,fade=t=out:st=4.5:d=0.5"
) -join ","
ffmpeg -y -v error -f lavfi -i "color=c=0x000000:s=1920x1080:d=5:r=30" -vf $ef @enc $end
$segs += $end

$list = ($segs | % { "file '$((Resolve-Path $_).Path -replace '\\','/')'" }) -join "`n"
[IO.File]::WriteAllText("scratch/cap/list.txt", $list)
ffmpeg -y -v error -f concat -safe 0 -i scratch/cap/list.txt -c copy $Out
ffprobe -v error -show_entries stream=width,height,duration,codec_name -of csv=p=0 $Out

