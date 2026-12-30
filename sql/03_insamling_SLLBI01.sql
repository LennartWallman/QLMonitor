/* ============================================================================
   Insamling av långsamma och blockerade frågor, del 2 av 2.
   KÖRS PÅ: SLLBI01 (efter 02_insamling_PWRSEDWDB01.sql).

   Hämtar varje minut bara de rader som inte redan är hämtade. Ett eget jobb, så att
   "Samla data" fortsätter fungera även om PWRSEDWDB01 inte svarar.
   Befintlig rensning av WhoWasActive (14 dagar) gäller även de här raderna.
   ============================================================================ */
USE Configurationsdb;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID(N'dbo.usp_HamtaAktivaFragor_PWRSEDWDB01') IS NULL
    EXEC (N'CREATE PROCEDURE dbo.usp_HamtaAktivaFragor_PWRSEDWDB01 AS RETURN 0;');
GO
ALTER PROCEDURE dbo.usp_HamtaAktivaFragor_PWRSEDWDB01
AS
BEGIN
    SET NOCOUNT ON;

    -- Samma namn som i MonitoredServers.host, annars visas raderna inte i QLMonitor.
    DECLARE @server nvarchar(128) = N'pwrsedwdb01.gaia.sll.se';
    DECLARE @sedan datetime;

    SELECT @sedan = MAX(collection_time)
    FROM dbo.WhoWasActive
    WHERE ServerName = @server;

    SET @sedan = ISNULL(@sedan, DATEADD(minute, -10, GETDATE()));

    INSERT INTO dbo.WhoWasActive (
        [dd hh:mm:ss.mss], session_id, sql_text, login_name, wait_info, CPU,
        tempdb_allocations, tempdb_current, blocking_session_id, reads, writes, physical_reads,
        used_memory, status, open_tran_count, percent_complete, host_name, database_name,
        program_name, start_time, login_time, request_id, collection_time, ServerName)
    SELECT
        f.[dd hh:mm:ss.mss], f.session_id, TRY_CAST(f.sql_text AS xml), f.login_name, f.wait_info, f.CPU,
        f.tempdb_allocations, f.tempdb_current, f.blocking_session_id, f.reads, f.writes, f.physical_reads,
        f.used_memory, f.status, f.open_tran_count, f.percent_complete, f.host_name, f.database_name,
        ISNULL(f.program_name, N''), f.start_time, f.login_time, f.request_id, f.collection_time, @server
    FROM [PWRSEDWDB01].QLMon.dbo.AktivaFragor f
    WHERE f.collection_time > @sedan;
END
GO
USE msdb;
GO
IF NOT EXISTS (SELECT 1 FROM dbo.sysjobs WHERE name = N'QLMonitor - Hämta aktiva frågor PWRSEDWDB01')
BEGIN
    DECLARE @agare sysname = SUSER_SNAME(0x01);
    EXEC dbo.sp_add_job @job_name = N'QLMonitor - Hämta aktiva frågor PWRSEDWDB01', @owner_login_name = @agare,
         @description = N'Hämtar långsamma och blockerade frågor från PWRSEDWDB01 till WhoWasActive.';
    EXEC dbo.sp_add_jobstep @job_name = N'QLMonitor - Hämta aktiva frågor PWRSEDWDB01', @step_name = N'Hämta',
         @subsystem = N'TSQL', @database_name = N'Configurationsdb',
         @command = N'EXEC dbo.usp_HamtaAktivaFragor_PWRSEDWDB01;';
    -- Startar 20 sekunder in i minuten, så att insamlingen på PWRSEDWDB01 hinner bli klar.
    EXEC dbo.sp_add_jobschedule @job_name = N'QLMonitor - Hämta aktiva frågor PWRSEDWDB01', @name = N'QLMonitor varje minut +20 s',
         @freq_type = 4, @freq_interval = 1, @freq_subday_type = 4, @freq_subday_interval = 1, @active_start_time = 20;
    EXEC dbo.sp_add_jobserver @job_name = N'QLMonitor - Hämta aktiva frågor PWRSEDWDB01';
END
GO
/* Kontroll efter ett par minuter:
   SELECT TOP 20 collection_time, session_id, login_name, database_name, wait_info
   FROM Configurationsdb.dbo.WhoWasActive WHERE ServerName = N'pwrsedwdb01.gaia.sll.se' ORDER BY collection_time DESC;

   Ångra:
   EXEC msdb.dbo.sp_delete_job @job_name = N'QLMonitor - Hämta aktiva frågor PWRSEDWDB01';
   USE Configurationsdb; DROP PROCEDURE dbo.usp_HamtaAktivaFragor_PWRSEDWDB01;
*/
