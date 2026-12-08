<#
.SYNOPSIS
  THALOS Phase 1 - Safe Supabase Production Deployment & Verification Workflow (Windows PowerShell 5.1+)

.DESCRIPTION
  Consolidates all 10 operator stages for Supabase project bsrwfaltzhrqyjatojgc:
    1. Preflight checks
    2. Project identity verification
    3. Migration history & schema compatibility inspection
    4. Backup artifact verification (requires BOTH schema & data dumps for Apply)
    5. Migration SQL validation
    6. Deployment preview
    7. Explicit production approval
    8. Migration deployment (never hides errors or repairs migration history)
    9. Post-deployment verification
   10. Execution report generation

  Defaults to read-only DryRun mode (-Mode DryRun). Production writes require -Mode Apply,
  verified schema + data backup artifacts (or active PITR), and interactive approval.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\supabase-phase1-deploy.ps1 -Mode Apply -SchemaBackupPath .\backups\schema.sql -DataBackupPath .\backups\data.sql
#>

[CmdletBinding()]
param(
  [ValidateSet('DryRun', 'Apply')]
  [string]$Mode = 'DryRun',

  [string]$ProjectRef = 'bsrwfaltzhrqyjatojgc',

  [string]$ExpectedBranch = 'feature/revenue-operations-outreach',

  [string]$SchemaBackupPath = '',

  [string]$DataBackupPath = '',

  [string]$RolesBackupPath = '',

  [string]$SqlBundlePath = 'database\migrations\new\MASTER_SUPABASE_MIGRATION.sql',

  [string]$ReportDir = 'docs\audits\supabase-phase-1\runs',

  [string]$ApprovalConfirmation = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$script:Timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$script:SupabaseExe = $null
$script:StepResults = New-Object System.Collections.Generic.List[object]
$script:DeploymentLog = New-Object System.Collections.Generic.List[string]

$script:CanonicalMigrationFiles = @(
  @{ Version = '000'; RelPath = 'database\migrations\new\000_v1_to_v2_reconcile.sql' },
  @{ Version = '001'; RelPath = 'database\migrations\001_extensions_and_config.sql' },
  @{ Version = '002'; RelPath = 'database\migrations\002_agents_and_workflows.sql' },
  @{ Version = '003'; RelPath = 'database\migrations\003_business_layer.sql' },
  @{ Version = '004'; RelPath = 'database\migrations\004_finance.sql' },
  @{ Version = '005'; RelPath = 'database\migrations\005_knowledge_integrations_audit.sql' },
  @{ Version = '007'; RelPath = 'database\migrations\007_memory_provenance_and_supersession.sql' },
  @{ Version = '008'; RelPath = 'database\migrations\008_refresh_agent_definitions.sql' },
  @{ Version = '009'; RelPath = 'database\migrations\009_revenue_operations_outreach.sql' },
  @{ Version = '010'; RelPath = 'database\migrations\new\010_operational_schema_fixes.sql' },
  @{ Version = '011'; RelPath = 'database\migrations\new\011_storage_and_worker_schedule.sql' },
  @{ Version = '006'; RelPath = 'database\migrations\006_vector_index.sql' },
  @{ Version = '012'; RelPath = 'database\migrations\new\012_restore_v1_archive_data.sql' }
)

function Add-StepResult {
  param(
    [string]$Step,
    [string]$Status,
    [string]$Detail
  )
  $script:StepResults.Add([PSCustomObject]@{
    Step      = $Step
    Status    = $Status
    Detail    = $Detail
    Timestamp = (Get-Date -Format 'o')
  })
}

function Write-ExecutionReport {
  param(
    [string]$FinalStatus
  )
  $fullReportDir = Join-Path $script:RepoRoot $ReportDir
  if (-not (Test-Path $fullReportDir)) {
    New-Item -ItemType Directory -Path $fullReportDir -Force | Out-Null
  }
  $reportFile = Join-Path $fullReportDir "phase1-run-$($script:Timestamp).md"
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("# THALOS Phase 1 Supabase Workflow Execution Report")
  $lines.Add("")
  $lines.Add("- **Timestamp:** $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')")
  $lines.Add("- **Mode:** $Mode")
  $lines.Add("- **Target Project Ref:** ``$ProjectRef``")
  $lines.Add("- **Final Status:** **$FinalStatus**")
  $lines.Add("")
  $lines.Add("| Step | Status | Detail |")
  $lines.Add("| :--- | :--- | :--- |")
  foreach ($r in $script:StepResults) {
    $safeDetail = ($r.Detail -replace "`r?`n", ' ' -replace '\|', '\|')
    $lines.Add("| $($r.Step) | $($r.Status) | $safeDetail |")
  }
  if ($script:DeploymentLog.Count -gt 0) {
    $lines.Add("")
    $lines.Add("## Captured Output Log")
    $lines.Add("")
    $lines.Add('```text')
    foreach ($entry in $script:DeploymentLog) {
      $lines.Add($entry)
    }
    $lines.Add('```')
  }
  $lines | Set-Content -Path $reportFile -Encoding UTF8
  Write-Host "`nExecution report written to: $reportFile" -ForegroundColor Cyan
}

function Fail-Workflow {
  param(
    [string]$Step,
    [string]$Message
  )
  Add-StepResult -Step $Step -Status 'FAIL' -Detail $Message
  Write-Host "`n[STOP] $Step failed: $Message" -ForegroundColor Red
  Write-ExecutionReport -FinalStatus 'FAILED'
  exit 1
}

function Resolve-SupabaseCli {
  $cmd = Get-Command supabase -ErrorAction SilentlyContinue
  if ($cmd) {
    return $cmd.Source
  }
  $npxCache = Join-Path $env:LOCALAPPDATA 'npm-cache\_npx'
  if (Test-Path $npxCache) {
    $candidates = @(Get-ChildItem -Path $npxCache -Directory -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Join-Path $_.FullName 'node_modules\@supabase\cli-windows-x64\bin\supabase.exe'
      if (Test-Path $p) { Get-Item $p }
    } | Sort-Object LastWriteTime -Descending)
    if ($candidates.Count -gt 0) {
      return $candidates[0].FullName
    }
  }
  return $null
}

function Invoke-SupabaseCli {
  param(
    [string[]]$Arguments,
    [string]$StepName,
    [switch]$IgnoreNonZero
  )
  $tempWorkdir = Join-Path $env:TEMP "thalos-supa-cli-$PID"
  if (-not (Test-Path $tempWorkdir)) {
    New-Item -ItemType Directory -Path $tempWorkdir -Force | Out-Null
  }
  $effectiveArgs = @('--workdir', $tempWorkdir) + $Arguments
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $raw = & $script:SupabaseExe @effectiveArgs 2>&1
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevPref
  }
  $text = ($raw | ForEach-Object { $_.ToString() }) -join "`n"
  if (-not $IgnoreNonZero -and $exitCode -ne 0) {
    Fail-Workflow -Step $StepName -Message "Supabase CLI exited with code $exitCode.`n$text"
  }
  return [PSCustomObject]@{
    ExitCode = $exitCode
    Output   = $text
  }
}

function Invoke-RemoteSqlReadOnly {
  param(
    [string]$Sql,
    [string]$StepName
  )
  $res = Invoke-SupabaseCli -StepName $StepName -Arguments @(
    'db', 'query',
    ("--remote=$ProjectRef"),
    '--read-only',
    '--output-format', 'json',
    $Sql
  )
  $objStart = $res.Output.IndexOf('{')
  $arrStart = $res.Output.IndexOf('[')
  if ($objStart -ge 0 -and ($arrStart -lt 0 -or $objStart -lt $arrStart)) {
    $jsonText = $res.Output.Substring($objStart).Trim()
    try {
      $parsed = $jsonText | ConvertFrom-Json
      if ($null -ne $parsed -and ($parsed.PSObject.Properties.Name -contains 'rows')) {
        return [PSCustomObject]@{ rows = @($parsed.rows) }
      }
    }
    catch {
      Fail-Workflow -Step $StepName -Message "Could not parse db query JSON object output:`n$jsonText`n$($_.Exception.Message)"
    }
  }
  if ($arrStart -lt 0) {
    Fail-Workflow -Step $StepName -Message "Expected JSON output from db query --read-only, got:`n$($res.Output)"
  }
  $jsonText = $res.Output.Substring($arrStart).Trim()
  try {
    $rows = @($jsonText | ConvertFrom-Json)
  }
  catch {
    Fail-Workflow -Step $StepName -Message "Could not parse db query JSON output:`n$jsonText`n$($_.Exception.Message)"
  }
  return [PSCustomObject]@{ rows = $rows }
}

function Test-BackupArtifact {
  param(
    [string]$PathValue,
    [string]$Label
  )
  if (-not $PathValue) { return $null }
  if (-not (Test-Path $PathValue)) {
    Fail-Workflow -Step '4. Backup Verification' -Message "$Label backup file not found: $PathValue"
  }
  $item = Get-Item $PathValue
  if ($item.Length -le 0) {
    Fail-Workflow -Step '4. Backup Verification' -Message "$Label backup file is empty (0 bytes): $PathValue"
  }
  $hash = (Get-FileHash -Path $item.FullName -Algorithm SHA256).Hash
  return [PSCustomObject]@{
    Path   = $item.FullName
    Bytes  = $item.Length
    SHA256 = $hash
  }
}

Push-Location $script:RepoRoot
try {
  Write-Host "============================================================" -ForegroundColor Cyan
  Write-Host " THALOS Phase 1 - Supabase Deployment Workflow ($Mode)" -ForegroundColor Cyan
  Write-Host " Target Project: $ProjectRef" -ForegroundColor Cyan
  Write-Host "============================================================" -ForegroundColor Cyan

  # ── 1. Preflight Checks ────────────────────────────────────────────────────
  Write-Host "`n[1/10] Running preflight checks..." -ForegroundColor Yellow
  $gitBranch = (git rev-parse --abbrev-ref HEAD 2>&1).Trim()
  if ($LASTEXITCODE -ne 0) { Fail-Workflow -Step '1. Preflight' -Message 'Not a valid git repository.' }
  if ($gitBranch -ne $ExpectedBranch) {
    Fail-Workflow -Step '1. Preflight' -Message "Active branch is '$gitBranch', expected '$ExpectedBranch'."
  }

  $script:SupabaseExe = Resolve-SupabaseCli
  if (-not $script:SupabaseExe) {
    Fail-Workflow -Step '1. Preflight' -Message 'Supabase CLI not found on PATH or npx cache. Install Supabase CLI first.'
  }
  $verRes = Invoke-SupabaseCli -StepName '1. Preflight' -Arguments @('--version')
  $whoamiRes = Invoke-SupabaseCli -StepName '1. Preflight' -Arguments @('whoami')
  if ($whoamiRes.Output -notmatch '(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b') {
    Fail-Workflow -Step '1. Preflight' -Message 'Supabase CLI is not authenticated. Run supabase login first.'
  }

  $fullBundlePath = Join-Path $script:RepoRoot $SqlBundlePath
  if (-not (Test-Path $fullBundlePath)) {
    Fail-Workflow -Step '1. Preflight' -Message "Target SQL bundle not found: $fullBundlePath"
  }
  Add-StepResult -Step '1. Preflight' -Status 'PASS' -Detail "Branch=$gitBranch, CLI=$($verRes.Output.Trim()), Authenticated=true"

  # ── 2. Project Identity Verification ───────────────────────────────────────
  Write-Host "[2/10] Verifying remote Supabase project identity..." -ForegroundColor Yellow
  $projRes = Invoke-SupabaseCli -StepName '2. Project Identity' -Arguments @('projects', 'list', '--output-format', 'json')
  $projJsonStart = $projRes.Output.IndexOf('{')
  if ($projJsonStart -lt 0) {
    Fail-Workflow -Step '2. Project Identity' -Message "Unable to parse projects list output."
  }
  $projPayload = $projRes.Output.Substring($projJsonStart) | ConvertFrom-Json
  $projects = @($projPayload.projects)
  $targetProject = $projects | Where-Object { $_.ref -eq $ProjectRef -or $_.id -eq $ProjectRef } | Select-Object -First 1
  if (-not $targetProject) {
    Fail-Workflow -Step '2. Project Identity' -Message "Project '$ProjectRef' not found in authenticated Supabase account."
  }
  if ($targetProject.status -ne 'ACTIVE_HEALTHY') {
    Fail-Workflow -Step '2. Project Identity' -Message "Project '$ProjectRef' status is '$($targetProject.status)', expected 'ACTIVE_HEALTHY'."
  }
  $dbIdentity = Invoke-RemoteSqlReadOnly -StepName '2. Project Identity' -Sql 'SELECT current_database() AS db, current_user AS usr;'
  $dbRow = $dbIdentity.rows[0]
  Add-StepResult -Step '2. Project Identity' -Status 'PASS' -Detail "Ref=$ProjectRef, Name=$($targetProject.name), Region=$($targetProject.region), DB=$($dbRow.db), Role=$($dbRow.usr)"

  # ── 3. Migration History & Schema Compatibility Inspection ─────────────────
  Write-Host "[3/10] Inspecting remote migration history and schema compatibility..." -ForegroundColor Yellow
  $migList = Invoke-SupabaseCli -StepName '3. Migration Status & Compatibility' -Arguments @('migration', 'list', ("--remote=$ProjectRef"))
  $migJsonStart = $migList.Output.IndexOf('{')
  $remoteMigCount = 0
  if ($migJsonStart -ge 0) {
    $migObj = $migList.Output.Substring($migJsonStart) | ConvertFrom-Json
    if ($migObj.migrations) { $remoteMigCount = @($migObj.migrations).Count }
  }

  $tablesObj = Invoke-RemoteSqlReadOnly -StepName '3. Migration Status & Compatibility' -Sql "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;"
  $publicTables = @($tablesObj.rows | ForEach-Object { $_.table_name })
  $hasSchemaMigrations = $publicTables -contains '_schema_migrations'
  $recordedVersions = @()
  if ($hasSchemaMigrations) {
    $verObj = Invoke-RemoteSqlReadOnly -StepName '3. Migration Status & Compatibility' -Sql "SELECT version FROM public._schema_migrations ORDER BY version;"
    $recordedVersions = @($verObj.rows | ForEach-Object { $_.version })
  }

  $idxObj = Invoke-RemoteSqlReadOnly -StepName '3. Migration Status & Compatibility' -Sql "SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('leads_pkey','clients_pkey','audit_log_pkey') ORDER BY indexname;"
  $v1Pkeys = @($idxObj.rows | ForEach-Object { "$($_.tablename).$($_.indexname)" })

  $bucketsObj = Invoke-RemoteSqlReadOnly -StepName '3. Migration Status & Compatibility' -Sql "SELECT id FROM storage.buckets ORDER BY id;"
  $buckets = @($bucketsObj.rows | Where-Object { $null -ne $_.id } | ForEach-Object { $_.id })

  $hasV1Leads = $publicTables -contains 'leads'
  $hasV2Agents = $publicTables -contains 'agents'
  $hasV1Archives = ($publicTables -contains 'leads_v1_archive') -or ($publicTables -contains 'clients_v1_archive')
  if ($hasV1Archives -and -not $hasV2Agents) {
    Fail-Workflow -Step '3. Migration Status & Compatibility' -Message "Unexpected partial migration state: *_v1_archive tables exist without v2 agents table. Manual inspection required before proceeding; never auto-repair."
  }
  if ($hasV2Agents -and -not $hasSchemaMigrations) {
    Fail-Workflow -Step '3. Migration Status & Compatibility' -Message "Unexpected partial state: v2 agents table exists without _schema_migrations tracking table."
  }
  if ($remoteMigCount -gt 0 -and -not $hasSchemaMigrations) {
    Fail-Workflow -Step '3. Migration Status & Compatibility' -Message "Unexpected state: supabase_migrations has $remoteMigCount entries but public._schema_migrations is absent."
  }

  $stateLabel = if ($hasV2Agents -and $hasSchemaMigrations) { 'v2_migrated' } elseif ($hasV1Leads) { 'v1_baseline' } else { 'empty_or_custom' }
  Add-StepResult -Step '3. Migration Status & Compatibility' -Status 'PASS' -Detail "State=$stateLabel, PublicTables=$($publicTables.Count), SupabaseCliMigrations=$remoteMigCount, _schema_migrations=[$($recordedVersions -join ',')], Pkeys=[$($v1Pkeys -join ',')], Buckets=$($buckets.Count)"

  # ── 4. Backup Artifact Verification ────────────────────────────────────────
  Write-Host "[4/10] Verifying backup artifacts..." -ForegroundColor Yellow
  $backupsRes = Invoke-SupabaseCli -StepName '4. Backup Verification' -Arguments @('backups', 'list', ("--remote=$ProjectRef"))
  $pitrEnabled = ($backupsRes.Output -match '"pitr_enabled"\s*:\s*true')
  $dockerRunning = $false
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $dockerRunning = $true }
  } finally {
    $ErrorActionPreference = $prevPref
  }

  $schemaArtifact = Test-BackupArtifact -PathValue $SchemaBackupPath -Label 'Schema'
  $dataArtifact = Test-BackupArtifact -PathValue $DataBackupPath -Label 'Data'
  $rolesArtifact = Test-BackupArtifact -PathValue $RolesBackupPath -Label 'Roles'

  $completeLogicalBackup = ($null -ne $schemaArtifact) -and ($null -ne $dataArtifact)
  if ($pitrEnabled) {
    Add-StepResult -Step '4. Backup Verification' -Status 'PASS' -Detail 'Supabase PITR is enabled.'
  } elseif ($completeLogicalBackup) {
    $rolesNote = if ($rolesArtifact) { "; Roles=$($rolesArtifact.Path) ($($rolesArtifact.Bytes)B, SHA256=$($rolesArtifact.SHA256))" } else { '' }
    Add-StepResult -Step '4. Backup Verification' -Status 'PASS' -Detail "Schema=$($schemaArtifact.Path) ($($schemaArtifact.Bytes)B, SHA256=$($schemaArtifact.SHA256)); Data=$($dataArtifact.Path) ($($dataArtifact.Bytes)B, SHA256=$($dataArtifact.SHA256))$rolesNote"
  } else {
    $missingMsg = "PITR=false, PhysicalBackups=0, DockerRunning=$dockerRunning. Complete backup requires BOTH -SchemaBackupPath and -DataBackupPath (never claim complete backup from schema-only or row-count JSON)."
    if ($Mode -eq 'Apply') {
      Fail-Workflow -Step '4. Backup Verification' -Message $missingMsg
    }
    Add-StepResult -Step '4. Backup Verification' -Status 'BLOCKED' -Detail $missingMsg
  }

  # ── 5. Migration Validation ────────────────────────────────────────────────
  Write-Host "[5/10] Validating migration SQL against known defects..." -ForegroundColor Yellow
  $sqlContent = Get-Content -Path $fullBundlePath -Raw -Encoding UTF8
  $validationErrors = New-Object System.Collections.Generic.List[string]
  $canonicalPlanMeta = New-Object System.Collections.Generic.List[object]

  foreach ($entry in $script:CanonicalMigrationFiles) {
    $absFile = Join-Path $script:RepoRoot $entry.RelPath
    $leafName = Split-Path -Path $absFile -Leaf
    if (-not (Test-Path $absFile)) {
      $validationErrors.Add("Missing canonical migration file: $($entry.RelPath)")
      continue
    }
    $fileHash = (Get-FileHash -Path $absFile -Algorithm SHA256).Hash.ToLowerInvariant()
    $canonicalPlanMeta.Add([PSCustomObject]@{
      Version  = $entry.Version
      FileName = $leafName
      RelPath  = $entry.RelPath
      SHA256   = $fileHash
    })
    if ($sqlContent -notmatch [regex]::Escape("-- >>> BEGIN SECTION: $leafName >>>")) {
      $validationErrors.Add("SqlBundle missing canonical section for $leafName.")
    }
  }

  if ($sqlContent -notmatch 'v1_archive_leads_pkey') {
    $validationErrors.Add("000_v1_to_v2_reconcile missing PK index rename (leads_pkey -> v1_archive_leads_pkey).")
  }
  if ($sqlContent -notmatch 'v1_archive_clients_pkey') {
    $validationErrors.Add("000_v1_to_v2_reconcile missing PK index rename (clients_pkey -> v1_archive_clients_pkey).")
  }
  if ($sqlContent -notmatch 'v1_archive_audit_log_pkey') {
    $validationErrors.Add("000_v1_to_v2_reconcile missing PK index rename (audit_log_pkey -> v1_archive_audit_log_pkey).")
  }
  $aqMatch = [regex]::Match($sqlContent, 'CREATE TABLE IF NOT EXISTS approval_queue[\s\S]*?\r?\n\);')
  $hasApprovalQueueUpdatedAt = ($aqMatch.Success -and ($aqMatch.Value -match '\bupdated_at\s+TIMESTAMPTZ')) -or
    ($sqlContent -match '(?im)^ALTER TABLE\s+(?:public\.)?approval_queue[\s\S]{0,200}ADD COLUMN(?:\s+IF NOT EXISTS)?\s+updated_at\b')
  if ($sqlContent -match 'UPDATE approval_queue SET status = ''expired'', updated_at = now\(\)' -and -not $hasApprovalQueueUpdatedAt) {
    $validationErrors.Add("expire_approvals() updates approval_queue.updated_at, but approval_queue has no updated_at column.")
  }
  if ($sqlContent -match '(?m)^(?!\s*--).*CREATE INDEX CONCURRENTLY') {
    $validationErrors.Add("SQL bundle contains active CREATE INDEX CONCURRENTLY, which cannot execute inside a transaction block.")
  }
  if ($sqlContent -notmatch '(?m)^BEGIN;' -or $sqlContent -notmatch '(?m)^COMMIT;') {
    $validationErrors.Add("SQL bundle is not wrapped in BEGIN; ... COMMIT; for atomic rollback on failure.")
  }

  $sha256 = (Get-FileHash -Path $fullBundlePath -Algorithm SHA256).Hash
  if ($validationErrors.Count -gt 0) {
    $errSummary = $validationErrors -join ' | '
    Fail-Workflow -Step '5. Migration Validation' -Message "Validation failed for $SqlBundlePath (SHA256=$sha256): $errSummary"
  }
  Add-StepResult -Step '5. Migration Validation' -Status 'PASS' -Detail "$SqlBundlePath validated (SHA256=$sha256, canonicalSteps=$($canonicalPlanMeta.Count), transactional=true, 0 known SQL defects)"

  # ── 6. Deployment Preview ──────────────────────────────────────────────────
  Write-Host "[6/10] Generating deployment preview..." -ForegroundColor Yellow
  $previewLines = @(
    "Target Project  : $ProjectRef ($($targetProject.name))",
    "Current DB State: $stateLabel ($($publicTables.Count) public tables)",
    "SQL Bundle      : $SqlBundlePath",
    "Bundle SHA-256  : $sha256"
  )
  foreach ($pl in $previewLines) { Write-Host "  $pl" }
  $script:DeploymentLog.Add("=== DEPLOYMENT PREVIEW ===")
  foreach ($pl in $previewLines) { $script:DeploymentLog.Add($pl) }
  Add-StepResult -Step '6. Deployment Preview' -Status 'PASS' -Detail "Previewed $SqlBundlePath against $ProjectRef ($stateLabel)"

  # ── 7. Explicit Production Approval ────────────────────────────────────────
  Write-Host "[7/10] Checking production approval gate..." -ForegroundColor Yellow
  if ($Mode -eq 'DryRun') {
    Add-StepResult -Step '7. Production Approval' -Status 'SKIPPED' -Detail 'DryRun mode active; halted intentionally before production writes.'
    Add-StepResult -Step '8. Migration Deployment' -Status 'SKIPPED' -Detail 'DryRun mode active.'
    Add-StepResult -Step '9. Post-Deployment Verification' -Status 'SKIPPED' -Detail 'DryRun mode active.'
    $dryStatus = if ($pitrEnabled -or $completeLogicalBackup) { 'DRY_RUN_PASSED' } else { 'DRY_RUN_PASSED_BACKUP_REQUIRED_FOR_APPLY' }
    Write-ExecutionReport -FinalStatus $dryStatus
    Write-Host "`nDry-run completed ($dryStatus). No production changes were made." -ForegroundColor Green
    exit 0
  }

  $expectedPhrase = "APPLY TO PRODUCTION $ProjectRef"
  Write-Host "WARNING: You are about to modify production Supabase project $ProjectRef." -ForegroundColor Red
  $confirmation = if ($ApprovalConfirmation) { $ApprovalConfirmation } else { Read-Host "Type exact phrase '$expectedPhrase' to proceed" }
  if ($confirmation -cne $expectedPhrase) {
    Fail-Workflow -Step '7. Production Approval' -Message 'Explicit approval phrase mismatch. Aborting without changes.'
  }
  Add-StepResult -Step '7. Production Approval' -Status 'PASS' -Detail 'Explicit operator confirmation received.'

  # ── 8. Migration Deployment ────────────────────────────────────────────────
  Write-Host "[8/10] Executing migration SQL on $ProjectRef..." -ForegroundColor Yellow
  $historyRows = ($canonicalPlanMeta | ForEach-Object {
    "  ('$($_.Version)', '$($_.FileName)', '$($_.SHA256)')"
  }) -join ",`n"
  $historyUpsertSql = @"
INSERT INTO public._schema_migrations (version, file_name, checksum)
VALUES
$historyRows
ON CONFLICT (version) DO UPDATE SET
  file_name = EXCLUDED.file_name,
  checksum  = EXCLUDED.checksum;
"@
  $effectiveBundleContent = $sqlContent -replace '(?m)^COMMIT;\s*$', "$historyUpsertSql`nCOMMIT;"
  $effectiveBundlePath = Join-Path $env:TEMP "thalos-phase1-apply-$PID.sql"
  Set-Content -Path $effectiveBundlePath -Value $effectiveBundleContent -Encoding UTF8

  $deployRes = Invoke-SupabaseCli -StepName '8. Migration Deployment' -Arguments @(
    'db', 'query',
    ("--remote=$ProjectRef"),
    '--file', $effectiveBundlePath,
    '--yes'
  )
  Remove-Item -Path $effectiveBundlePath -Force -ErrorAction SilentlyContinue
  $script:DeploymentLog.Add("=== DEPLOYMENT OUTPUT ===")
  $script:DeploymentLog.Add($deployRes.Output)
  Add-StepResult -Step '8. Migration Deployment' -Status 'PASS' -Detail "Applied $SqlBundlePath ($($canonicalPlanMeta.Count) canonical migrations recorded with SHA-256) via supabase db query --remote $ProjectRef"

  # ── 9. Post-Deployment Verification ────────────────────────────────────────
  Write-Host "[9/10] Running post-deployment verification..." -ForegroundColor Yellow
  $verifySql = @"
SELECT
  (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public') AS public_tables_count,
  (SELECT COUNT(*) FROM public._schema_migrations) AS migrations_recorded,
  (SELECT COUNT(*) FROM public.agents) AS agents_count,
  (SELECT COUNT(*) FROM public.tools) AS tools_count,
  (SELECT COUNT(*) FROM public.workflow_definitions) AS workflows_count,
  (SELECT COUNT(*) FROM public.integrations) AS integrations_count,
  (SELECT COUNT(*) FROM public.worker_schedules WHERE enabled = true) AS active_worker_schedules,
  EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'outreach-attachments') AS outreach_bucket_ready,
  EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'match_document_chunks') AS match_document_chunks_ready,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'approval_queue' AND column_name = 'updated_at') AS approval_queue_updated_at_ready;
"@
  $verifyObj = Invoke-RemoteSqlReadOnly -StepName '9. Post-Deployment Verification' -Sql $verifySql
  $v = $verifyObj.rows[0]
  $script:DeploymentLog.Add("=== POST-DEPLOYMENT VERIFICATION ===")
  $script:DeploymentLog.Add(($v | ConvertTo-Json -Compress))
  if (-not $v.outreach_bucket_ready -or -not $v.match_document_chunks_ready -or -not $v.approval_queue_updated_at_ready -or [int]$v.migrations_recorded -lt 13 -or [int]$v.agents_count -lt 9 -or [int]$v.tools_count -lt 25 -or [int]$v.workflows_count -lt 7 -or [int]$v.integrations_count -lt 10 -or [int]$v.active_worker_schedules -lt 4) {
    Fail-Workflow -Step '9. Post-Deployment Verification' -Message "Verification assertion failed: $($v | ConvertTo-Json -Compress)"
  }
  Add-StepResult -Step '9. Post-Deployment Verification' -Status 'PASS' -Detail ($v | ConvertTo-Json -Compress)

  # ── 10. Execution Report Generation ────────────────────────────────────────
  Write-ExecutionReport -FinalStatus 'APPLIED_AND_VERIFIED'
  Write-Host "`nPhase 1 Supabase deployment verified cleanly." -ForegroundColor Green
} finally {
  Pop-Location
}
