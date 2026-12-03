param([string]$ServerUrl='http://127.0.0.1:8765',[string]$StateDir='',[string]$NodePath='',[switch]$SmokeTest,[switch]$ShowPanel)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
$uri=[Uri]$ServerUrl
if($uri.Scheme -ne 'http' -or $uri.Host -notin @('127.0.0.1','localhost') -or $uri.AbsolutePath -ne '/' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment){throw 'Only a local workbench URL is allowed'}
$ServerUrl=$uri.GetLeftPart([UriPartial]::Authority)
if(-not $StateDir){if(Test-Path -LiteralPath 'D:\'){$StateDir='D:\织影工作台\悬浮球'}else{$StateDir=Join-Path $env:LOCALAPPDATA 'Zhiying\FloatingNotice'}}
$StateDir=[IO.Path]::GetFullPath($StateDir)
[IO.Directory]::CreateDirectory($StateDir) | Out-Null
if(-not $NodePath){$NodePath=(Get-Command node.exe -ErrorAction Stop).Source}
$utf8=New-Object Text.UTF8Encoding $false
$hash=[Security.Cryptography.SHA256]::Create()
$identity=[BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($ServerUrl+'|'+$StateDir))).Replace('-','').Substring(0,20)
$hash.Dispose()
$created=$false
$mutex=New-Object Threading.Mutex($true,('Local\ZhiyingVideoBubble-'+$identity),[ref]$created)
if(-not $created){if($ShowPanel){[IO.File]::WriteAllText((Join-Path $StateDir 'show-panel.request'),'open',$utf8)};$mutex.Dispose();exit 0}
$script:worker=$null;$script:state=$null;$script:firstSnapshot=$true;$script:panelSignature='';$script:dragged=$false;$script:dragStart=$null;$script:closing=$false;$script:retryAt=[DateTime]::MinValue
$script:shownKeys=New-Object 'Collections.Generic.HashSet[string]'
$script:readKeys=New-Object 'Collections.Generic.HashSet[string]'
function Write-Health([string]$stage){try{[IO.File]::WriteAllText((Join-Path $StateDir 'runtime.json'),(@{stage=$stage;pid=$PID;ballVisible=$ball.IsVisible;panelVisible=$panel.IsVisible;at=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Compress),$utf8)}catch{}}
function Read-LocalJson([string]$file){
    $stream=[IO.File]::Open($file,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    $reader=New-Object IO.StreamReader($stream,[Text.Encoding]::UTF8)
    try{return ($reader.ReadToEnd() | ConvertFrom-Json)}finally{$reader.Dispose();$stream.Dispose()}
}
function Save-Position {
    try{[IO.File]::WriteAllText((Join-Path $StateDir 'position.json'),(@{left=$ball.Left;top=$ball.Top}|ConvertTo-Json -Compress),$utf8)}catch{}
}
function Open-LocalUrl([string]$value){
    try{$target=[Uri]$value;if($target.GetLeftPart([UriPartial]::Authority) -ne $ServerUrl -or $target.UserInfo){return};Start-Process -FilePath $target.AbsoluteUri | Out-Null}catch{}
}
function Start-OwnedWorker {
    if($script:worker -and -not $script:worker.HasExited){return}
    if([DateTime]::Now -lt $script:retryAt){return};$script:retryAt=[DateTime]::Now.AddSeconds(30)
    $watch=Join-Path $PSScriptRoot 'watch.cjs'
    $arguments='"'+$watch+'" --state-dir "'+$StateDir+'" --server "'+$ServerUrl+'" --parent-pid '+$PID
    Write-Health 'starting-worker'
    $script:worker=Start-Process -FilePath $NodePath -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $StateDir 'worker.log') -RedirectStandardError (Join-Path $StateDir 'worker-error.log')
    Write-Health 'worker-started'
}
function New-Window([string]$title,[double]$width,[double]$height) {
    $w=New-Object Windows.Window;$w.Title=$title;$w.Width=$width;$w.Height=$height;$w.WindowStyle='None';$w.ResizeMode='NoResize';$w.AllowsTransparency=$true;$w.Background='Transparent';$w.Topmost=$true;$w.ShowInTaskbar=$false;$w.WindowStartupLocation='Manual';return $w
}
function Load-Content([string]$markup){$reader=New-Object Xml.XmlNodeReader ([xml]$markup);return [Windows.Markup.XamlReader]::Load($reader)}
$ball=New-Window '织影视频通知悬浮球' 76 76
$ball.ShowActivated=$false
$ball.Content=Load-Content @'
<Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
 <Border x:Name="BallFace" Width="60" Height="60" CornerRadius="30" Background="#176D5B" BorderBrush="#D5E9E0" BorderThickness="2" HorizontalAlignment="Center" VerticalAlignment="Center" Cursor="Hand">
  <StackPanel VerticalAlignment="Center"><TextBlock Text="织" FontSize="22" FontWeight="Bold" Foreground="White" HorizontalAlignment="Center"/><TextBlock x:Name="BallStatus" Text="连接中" FontSize="10" Foreground="#E0F0E9" HorizontalAlignment="Center"/></StackPanel>
 </Border>
 <Border x:Name="Badge" Background="#E06B38" CornerRadius="11" MinWidth="22" Height="22" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,3,2,0" Visibility="Collapsed"><TextBlock x:Name="BadgeText" Foreground="White" FontSize="11" FontWeight="Bold" HorizontalAlignment="Center" VerticalAlignment="Center" Margin="4,0"/></Border>
</Grid>
'@
$face=$ball.Content.FindName('BallFace');$ballStatus=$ball.Content.FindName('BallStatus');$badge=$ball.Content.FindName('Badge');$badgeText=$ball.Content.FindName('BadgeText')
[Windows.Automation.AutomationProperties]::SetName($face,'织影视频通知悬浮球，点击查看通知，拖动移动位置')
$area=[Windows.SystemParameters]::WorkArea
$ball.Left=$area.Right-100;$ball.Top=$area.Bottom-190
try{$position=Read-LocalJson (Join-Path $StateDir 'position.json');$left=[double]$position.left;$top=[double]$position.top;if(-not [double]::IsNaN($left) -and -not [double]::IsInfinity($left)){$ball.Left=[Math]::Max($area.Left,[Math]::Min($left,$area.Right-76))};if(-not [double]::IsNaN($top) -and -not [double]::IsInfinity($top)){$ball.Top=[Math]::Max($area.Top,[Math]::Min($top,$area.Bottom-76))}}catch{}
$panel=New-Window '织影视频完成通知' 350 440
$panel.ShowInTaskbar=$true
$panel.AllowsTransparency=$false;$panel.WindowStyle='SingleBorderWindow';$panel.Background='White'
$panel.Content=Load-Content @'
<Border xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Background="White" BorderBrush="#D9E4DF" BorderThickness="1" CornerRadius="14" Padding="16">
 <DockPanel>
  <StackPanel DockPanel.Dock="Top"><DockPanel><Button x:Name="ClosePanel" DockPanel.Dock="Right" Content="×" Width="26" Height="26" Background="Transparent" BorderThickness="0" FontSize="18"/><TextBlock Text="视频任务通知" FontSize="18" FontWeight="Bold" Foreground="#173F35" VerticalAlignment="Center"/></DockPanel><TextBlock x:Name="PanelStatus" Text="连接工作台中…" FontSize="12" Foreground="#66786D" Margin="0,8,0,12" TextWrapping="Wrap"/></StackPanel>
  <StackPanel DockPanel.Dock="Bottom" Orientation="Horizontal" Margin="0,12,0,0"><Button x:Name="OpenWorkbench" Content="打开工作台" Padding="10,6" Margin="0,0,8,0"/><Button x:Name="ReadAll" Content="全部已读" Padding="10,6" Margin="0,0,8,0"/><Button x:Name="ExitBubble" Content="退出" Padding="10,6"/></StackPanel>
  <ScrollViewer VerticalScrollBarVisibility="Auto"><StackPanel x:Name="NotificationItems"/></ScrollViewer>
 </DockPanel>
</Border>
'@
$panelStatus=$panel.Content.FindName('PanelStatus');$items=$panel.Content.FindName('NotificationItems')
$toast=New-Window '织影视频完成小提示' 315 94;$toast.ShowActivated=$false
$toast.Content=Load-Content @'
<Border xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Background="#173F35" BorderBrush="#3C8D72" BorderThickness="1" CornerRadius="12" Padding="14" Cursor="Hand"><StackPanel><TextBlock x:Name="ToastHeading" Text="视频已完成" FontSize="15" FontWeight="Bold" Foreground="White"/><TextBlock x:Name="ToastTitle" Foreground="#DCEFE7" FontSize="12" Margin="0,6,0,0" TextTrimming="CharacterEllipsis"/><TextBlock Text="点击查看 · 8 秒后收起" Foreground="#A9D2BF" FontSize="10" Margin="0,4,0,0"/></StackPanel></Border>
'@
$script:toastUntil=[DateTime]::MinValue;$script:toastKey=''
function Position-Popups {
    $work=[Windows.SystemParameters]::WorkArea
    foreach($w in @($panel,$toast)){$w.Left=[Math]::Max($work.Left,[Math]::Min($ball.Left-$w.Width-8,$work.Right-$w.Width));$w.Top=[Math]::Max($work.Top,[Math]::Min($ball.Top,$work.Bottom-$w.Height))}
}
function Write-Acknowledgement([string[]]$ids){
    try{
        foreach($id in $ids){[void]$script:readKeys.Add($id)}
        [IO.File]::WriteAllText((Join-Path $StateDir 'acknowledge.json'),(@{ids=@($script:readKeys)}|ConvertTo-Json -Compress),$utf8)
        foreach($n in @($script:state.notifications)){if($n.key -in $ids){$n.read=$true}}
        $script:state.unreadCount=@($script:state.notifications|Where-Object {-not $_.read}).Count
        $script:panelSignature='';Render-State
    }catch{}
}
function Show-Panel {Position-Popups;$toast.Hide();$panel.Show();[void]$panel.Activate();$script:panelSignature='';Render-State}
function Render-State {
    if(-not $script:state){return}
    $s=$script:state
    $online=$s.connection -eq 'online'
    try{if(([DateTimeOffset]::Now-[DateTimeOffset]::Parse($s.checkedAt)).TotalSeconds -gt 25){$online=$false}}catch{$online=$false}
    if(-not $online){$face.Background='#68786F';$ballStatus.Text='未连接';$panelStatus.Text='工作台未连接；后台服务启动后会自动恢复。'}
    elseif($s.activeCount -gt 0){$face.Background='#176D5B';$ballStatus.Text='生成 '+$s.activeCount;$panelStatus.Text='正在生成 '+$s.activeCount+' 条'+$(if($null -ne $s.activeProgress){' · 进度约 '+$s.activeProgress+'%'}else{''})}
    else{$face.Background='#176D5B';$ballStatus.Text='已就绪';$panelStatus.Text='后台已连接，视频保存完成后会在这里提醒。'}
    $unread=[int]$s.unreadCount;$badge.Visibility=$(if($unread -gt 0){'Visible'}else{'Collapsed'});$badgeText.Text=$(if($unread -gt 99){'99+'}else{[string]$unread})
    $ball.ToolTip='织影视频通知 · 未读 '+$unread+' 条；点击查看，拖动移动，右键退出。'
    if($panel.IsVisible){
        $signature=(@($s.notifications|ForEach-Object {$_.key+':'+$_.read}) -join '|')
        if($script:panelSignature -ne $signature -or $items.Children.Count -eq 0){
            $script:panelSignature=$signature;$items.Children.Clear()
            if(@($s.notifications).Count -eq 0){$empty=New-Object Windows.Controls.TextBlock;$empty.Text='还没有新的通知。已有历史不会重复提醒；新视频完成后会显示在这里。';$empty.TextWrapping='Wrap';$empty.Foreground='#6B7D72';$empty.Margin='0,16,0,0';[void]$items.Children.Add($empty)}
            foreach($n in @($s.notifications)){
                $button=New-Object Windows.Controls.Button;$button.Padding='10';$button.Margin='0,0,0,8';$button.HorizontalContentAlignment='Stretch';$button.Background=$(if($n.read){'#F5F7F5'}else{'#EAF6EE'});$button.BorderBrush='#D9E4DF';$button.Cursor='Hand';$button.Tag=$n
                $stack=New-Object Windows.Controls.StackPanel
                $heading=New-Object Windows.Controls.TextBlock;$heading.Text=$(if($n.status -eq 'completed'){'视频已完成'}else{'任务失败'})+$(if($n.read){' · 已读'}else{' · 未读'});$heading.FontWeight='Bold';$heading.Foreground=$(if($n.status -eq 'completed'){'#176D5B'}else{'#B34C36'});[void]$stack.Children.Add($heading)
                $title=New-Object Windows.Controls.TextBlock;$title.Text=[string]$n.title;$title.TextWrapping='Wrap';$title.Margin='0,5,0,0';[void]$stack.Children.Add($title)
                $time=New-Object Windows.Controls.TextBlock;try{$time.Text=([DateTimeOffset]::Parse($n.at).LocalDateTime).ToString('MM-dd HH:mm')+' · '+$(if($n.status -eq 'completed'){'点击打开成片'}else{'点击打开工作台查看'})}catch{$time.Text='点击查看'};$time.FontSize=10;$time.Foreground='#718176';$time.Margin='0,6,0,0';[void]$stack.Children.Add($time)
                $button.Content=$stack;$button.Add_Click({param($sender,$eventArgs);Write-Acknowledgement @([string]$sender.Tag.key);Open-LocalUrl ([string]$sender.Tag.url)})
                [void]$items.Children.Add($button)
            }
        }
    }
}
$panel.Content.FindName('ClosePanel').Add_Click({$panel.Hide()})
$panel.Content.FindName('OpenWorkbench').Add_Click({Open-LocalUrl ($ServerUrl+'/')})
$panel.Content.FindName('ReadAll').Add_Click({if($script:state){Write-Acknowledgement @($script:state.notifications|ForEach-Object {[string]$_.key})}})
$panel.Content.FindName('ExitBubble').Add_Click({$ball.Close()})
$panel.Add_Deactivated({$panel.Hide()});$panel.Add_KeyDown({param($sender,$e);if($e.Key -eq 'Escape'){$panel.Hide()}})
$panel.Add_Closing({param($sender,$e);if(-not $script:closing){$e.Cancel=$true;$panel.Hide()}})
$toast.Content.Add_MouseLeftButtonUp({Show-Panel})
$ball.Add_LocationChanged({Position-Popups})
$ball.Content.Add_MouseLeftButtonDown({param($sender,$e);$script:dragStart=$e.GetPosition($ball);$script:dragged=$false})
$ball.Content.Add_MouseMove({param($sender,$e);if($e.LeftButton -eq 'Pressed' -and $script:dragStart -and -not $script:dragged){$p=$e.GetPosition($ball);if([Math]::Abs($p.X-$script:dragStart.X)+[Math]::Abs($p.Y-$script:dragStart.Y) -gt 5){$script:dragged=$true;try{$ball.DragMove();Save-Position}catch{}}}})
$ball.Content.Add_MouseLeftButtonUp({if(-not $script:dragged){if($panel.IsVisible){$panel.Hide()}else{Show-Panel}};$script:dragStart=$null;Save-Position})
$menu=New-Object Windows.Controls.ContextMenu
foreach($entry in @(@('查看通知',{Show-Panel}),@('打开工作台',{Open-LocalUrl ($ServerUrl+'/')}),@('全部已读',{if($script:state){Write-Acknowledgement @($script:state.notifications|ForEach-Object {[string]$_.key})}}),@('退出悬浮球',{$ball.Close()}))){$item=New-Object Windows.Controls.MenuItem;$item.Header=$entry[0];$item.Add_Click($entry[1]);[void]$menu.Items.Add($item)}
$ball.ContextMenu=$menu
$ball.Add_Loaded({if($ShowPanel){Show-Panel};Write-Health 'window-visible'})
$timer=New-Object Windows.Threading.DispatcherTimer;$timer.Interval=[TimeSpan]::FromSeconds(1)
$timer.Add_Tick({
    try{
        $showRequest=Join-Path $StateDir 'show-panel.request'
        if(Test-Path -LiteralPath $showRequest){[IO.File]::Delete($showRequest);Show-Panel}
        Start-OwnedWorker
        $snapshot=Read-LocalJson (Join-Path $StateDir 'snapshot.json')
        foreach($n in @($snapshot.notifications)){if($script:readKeys.Contains([string]$n.key)){$n.read=$true}}
        $snapshot.unreadCount=@($snapshot.notifications|Where-Object {-not $_.read}).Count
        $script:state=$snapshot
        if($toast.IsVisible -and $script:toastKey -and @($snapshot.notifications|Where-Object {$_.key -eq $script:toastKey -and -not $_.read}).Count -eq 0){$toast.Hide()}
        $fresh=@($snapshot.notifications|Where-Object {-not $_.read -and -not $script:shownKeys.Contains([string]$_.key)})
        if($fresh.Count -gt 0 -and -not $script:firstSnapshot){
            $completed=@($fresh|Where-Object {$_.status -eq 'completed'})
            $item=$(if($completed.Count -gt 0){$completed[0]}else{$fresh[0]})
            $toast.Content.FindName('ToastHeading').Text=$(if($completed.Count -gt 0){'有 '+$completed.Count+' 条视频跑好了'}else{'有任务失败'})
            $script:toastKey=[string]$item.key;$toast.Content.FindName('ToastTitle').Text=[string]$item.title;Position-Popups;$toast.Show();$script:toastUntil=[DateTime]::Now.AddSeconds(8)
        }
        foreach($n in @($snapshot.notifications)){[void]$script:shownKeys.Add([string]$n.key)}
        $script:firstSnapshot=$false;Render-State
    }catch{$ballStatus.Text='连接中'}
    if($toast.IsVisible -and [DateTime]::Now -ge $script:toastUntil){$toast.Hide()}
})
$ball.Add_Closed({$script:closing=$true;$timer.Stop();Save-Position;$panel.Close();$toast.Close();if($script:worker -and -not $script:worker.HasExited){try{$script:worker.Kill();$script:worker.WaitForExit(3000)}catch{}}})
try{
    if($SmokeTest){@{loaded=$true;topmost=$ball.Topmost;width=$ball.Width;stateDir=$StateDir;panelItems=$items.Children.Count}|ConvertTo-Json -Compress;return}
    Start-OwnedWorker;$timer.Start();Write-Health 'showing-window';[void]$ball.ShowDialog()
}finally{try{$mutex.ReleaseMutex()}catch{};$mutex.Dispose()}
