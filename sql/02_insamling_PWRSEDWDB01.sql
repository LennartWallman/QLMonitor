/* ============================================================================
   Insamling av långsamma och blockerade frågor, del 1 av 2.
   KÖRS PÅ: PWRSEDWDB01 (före 03_insamling_SLLBI01.sql).

   Varje minut sparas frågor som har kört i minst 5 sekunder, är blockerade eller
   blockerar någon annan. Raderna ligger kvar här i 2 dygn. SLLBI01 hämtar dem.
   ============================================================================ */
USE QLMon;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID(N'dbo.AktivaFragor') IS NULL
BEGIN
    CREATE TABLE dbo.AktivaFragor (
        id                  bigint IDENTITY(1,1) NOT NULL,
        collection_time     datetime       NOT NULL,
        [dd hh:mm:ss.mss]   varchar(8000)  NULL,
        session_id          smallint       NOT NULL,
        sql_text            nvarchar(max)  NULL,   -- text, eftersom XML inte kan läsas via länkad server
        login_name          nvarchar(128)  NOT NULL,
        wait_info           nvarchar(4000) NULL,
        CPU                 varchar(30)    NULL,
        tempdb_allocations  varchar(30)    NULL,
        tempdb_current      varchar(30)    NULL,
        blocking_session_id smallint       NULL,
        reads               varchar(30)    NULL,
        writes              varchar(30)    NULL,
        physical_reads      varchar(30)    NULL,
        used_memory         varchar(30)    NULL,
        status              varchar(30)    NOT NULL,
        open_tran_count     varchar(30)    NULL,
        percent_complete    varchar(30)    NULL,
        host_name           nvarchar(128)  NULL,
        database_name       nvarchar(128)  NULL,
        program_name        nvarchar(128)  NULL,
        start_time          datetime       NOT NULL,
        login_time          datetime       NULL,
        request_id          int            NULL,
        CONSTRAINT PK_AktivaFragor PRIMARY KEY CLUSTERED (collection_time, id)
    );
END
GO
IF OBJECT_ID(N'dbo.usp_SamlaAktivaFragor') IS NULL
    EXEC (N'CREATE PROCEDURE dbo.usp_SamlaAktivaFragor AS RETURN 0;');
GO
ALTER PROCEDURE dbo.usp_SamlaAktivaFragor
AS
BEGIN
    SET NOCOUNT ON;

    -- Kolumnernas ordning måste vara samma som i @output_column_list nedan.
    CREATE TABLE #nu (
        [dd hh:mm:ss.mss] varchar(8000) NULL, session_id smallint NOT NULL, sql_text xml NULL,
        login_name nvarchar(128) NOT NULL, wait_info nvarchar(4000) NULL, CPU varchar(30) NULL,
        tempdb_allocations varchar(30) NULL, tempdb_current varchar(30) NULL,
        blocking_session_id smallint NULL, reads varchar(30) NULL, writes varchar(30) NULL,
        physical_reads varchar(30) NULL, used_memory varchar(30) NULL, status varchar(30) NOT NULL,
        open_tran_count varchar(30) NULL, percent_complete varchar(30) NULL,
        host_name nvarchar(128) NULL, database_name nvarchar(128) NULL, program_name nvarchar(128) NULL,
        start_time datetime NOT NULL, login_time datetime NULL, request_id int NULL,
        collection_time datetime NOT NULL
    );

    EXEC master.dbo.sp_WhoIsActive
        @get_transaction_info = 1,
        @output_column_list = '[dd hh:mm:ss.mss][session_id][sql_text][login_name][wait_info][CPU][tempdb_allocations][tempdb_current][blocking_session_id][reads][writes][physical_reads][used_memory][status][open_tran_count][percent_complete][host_name][database_name][program_name][start_time][login_time][request_id][collection_time]',
        @destination_table = '#nu';

    INSERT INTO dbo.AktivaFragor (
        collection_time, [dd hh:mm:ss.mss], session_id, sql_text, login_name, wait_info, CPU,
        tempdb_allocations, tempdb_current, blocking_session_id, reads, writes, physical_reads,
        used_memory, status, open_tran_count, percent_complete, host_name, database_name,
        program_name, start_time, login_time, request_id)
    SELECT
        n.collection_time, n.[dd hh:mm:ss.mss], n.session_id, CAST(n.sql_text AS nvarchar(max)),
        n.login_name, n.wait_info, n.CPU, n.tempdb_allocations, n.tempdb_current,
        n.blocking_session_id, n.reads, n.writes, n.physical_reads, n.used_memory, n.status,
        n.open_tran_count, n.percent_complete, n.host_name, n.database_name, n.program_name,
        n.start_time, n.login_time, n.request_id
    FROM #nu n
    WHERE (n.status NOT IN ('sleeping', 'dormant') AND n.start_time <= DATEADD(second, -5, n.collection_time))
       OR n.blocking_session_id > 0
       OR EXISTS (SELECT 1 FROM #nu b WHERE b.blocking_session_id = n.session_id);

    DELETE FROM dbo.AktivaFragor WHERE collection_time < DATEADD(day, -2, GETDATE());
END
GO
-- Kontot som SLLBI01 ansluter med får bara läsa den här tabellen.
IF USER_ID(N'QLMonitor_Link') IS NULL
    CREATE USER [QLMonitor_Link] FOR LOGIN [QLMonitor_Link];
GRANT SELECT ON dbo.AktivaFragor TO [QLMonitor_Link];
GO
USE msdb;
GO
IF NOT EXISTS (SELECT 1 FROM dbo.sysjobs WHERE name = N'QLMonitor - Samla aktiva frågor')
BEGIN
    DECLARE @agare sysname = SUSER_SNAME(0x01);
    EXEC dbo.sp_add_job @job_name = N'QLMonitor - Samla aktiva frågor', @owner_login_name = @agare,
         @description = N'Sparar långsamma och blockerade frågor i QLMon.dbo.AktivaFragor. Hämtas av SLLBI01.';
    EXEC dbo.sp_add_jobstep @job_name = N'QLMonitor - Samla aktiva frågor', @step_name = N'Samla',
         @subsystem = N'TSQL', @database_name = N'QLMon', @command = N'EXEC dbo.usp_SamlaAktivaFragor;';
    EXEC dbo.sp_add_jobschedule @job_name = N'QLMonitor - Samla aktiva frågor', @name = N'QLMonitor varje minut',
         @freq_type = 4, @freq_interval = 1, @freq_subday_type = 4, @freq_subday_interval = 1;
    EXEC dbo.sp_add_jobserver @job_name = N'QLMonitor - Samla aktiva frågor';
END
GO
/* Kontroll efter ett par minuter:
   SELECT TOP 20 collection_time, session_id, login_name, database_name, wait_info, blocking_session_id
   FROM QLMon.dbo.AktivaFragor ORDER BY collection_time DESC;

   Ångra:
   EXEC msdb.dbo.sp_delete_job @job_name = N'QLMonitor - Samla aktiva frågor';
   USE QLMon; DROP PROCEDURE dbo.usp_SamlaAktivaFragor; DROP TABLE dbo.AktivaFragor; DROP USER [QLMonitor_Link];
*/
