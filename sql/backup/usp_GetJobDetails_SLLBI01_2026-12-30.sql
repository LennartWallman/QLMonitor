CREATE PROCEDURE [dbo].[usp_GetJobDetails]
    @ShowSystemJobs BIT = 0  -- Vi lägger till en parameter med standardvärde 0 (dölj)
AS
BEGIN
    SET NOCOUNT ON;
 
    SELECT 
        j.job_id AS JobID,
        j.job_id AS job_id,
        ISNULL(v.Rapportnamn, j.name) AS JobName, 
        j.name AS OriginalJobName,
        v.[Sökväg till Rapport] AS ReportPath,
        v.[Prenumerationsbeskrivning] AS SubscriptionDescription,
        c.name AS CategoryName,
        j.enabled AS IsEnabled,
        
        -- Status
        CASE 
            WHEN ja.run_requested_date IS NOT NULL AND ja.stop_execution_date IS NULL THEN 'Executing'
            WHEN jh.run_status = 0 THEN 'Failed' 
            WHEN jh.run_status = 1 THEN 'Succeeded' 
            WHEN jh.run_status = 2 THEN 'Retry' 
            WHEN jh.run_status = 3 THEN 'Canceled' 
            ELSE 'Unknown' 
        END AS LastRunStatus,
        
        -- Senaste körning
        CASE 
            WHEN jh.run_date IS NULL OR jh.run_date = 0 THEN NULL
            ELSE TRY_CONVERT(DATETIME, 
                    SUBSTRING(CAST(jh.run_date AS CHAR(8)), 1, 4) + '-' +
                    SUBSTRING(CAST(jh.run_date AS CHAR(8)), 5, 2) + '-' +
                    SUBSTRING(CAST(jh.run_date AS CHAR(8)), 7, 2) + ' ' +
                    SUBSTRING(RIGHT('000000' + CAST(jh.run_time AS VARCHAR(6)), 6), 1, 2) + ':' +
                    SUBSTRING(RIGHT('000000' + CAST(jh.run_time AS VARCHAR(6)), 6), 3, 2) + ':' +
                    SUBSTRING(RIGHT('000000' + CAST(jh.run_time AS VARCHAR(6)), 6), 5, 2)
                 )
        END AS LastRunDateTime,
 
        -- Nästa körning
        CASE 
            WHEN js.next_run_date IS NULL OR js.next_run_date = 0 THEN NULL
            ELSE TRY_CONVERT(DATETIME, 
                    SUBSTRING(CAST(js.next_run_date AS CHAR(8)), 1, 4) + '-' +
                    SUBSTRING(CAST(js.next_run_date AS CHAR(8)), 5, 2) + '-' +
                    SUBSTRING(CAST(js.next_run_date AS CHAR(8)), 7, 2) + ' ' +
                    SUBSTRING(RIGHT('000000' + CAST(js.next_run_time AS VARCHAR(6)), 6), 1, 2) + ':' +
                    SUBSTRING(RIGHT('000000' + CAST(js.next_run_time AS VARCHAR(6)), 6), 3, 2) + ':' +
                    SUBSTRING(RIGHT('000000' + CAST(js.next_run_time AS VARCHAR(6)), 6), 5, 2)
                 )
        END AS NextRunDateTime,
 
        ISNULL(ja.last_executed_step_id, 0) + 1 AS CurrentStep,
        (SELECT COUNT(*) FROM msdb.dbo.sysjobsteps js2 WHERE js2.job_id = j.job_id) AS TotalSteps,
        jh.message AS ErrorMessage,
        CASE 
            WHEN jh.run_status = 0 THEN 'SQL_ERROR_' + CAST(ISNULL(jh.sql_message_id, 0) AS VARCHAR(10))
            ELSE NULL 
        END AS ErrorCode
 
    FROM msdb.dbo.sysjobs j
    INNER JOIN msdb.dbo.syscategories c ON j.category_id = c.category_id
    
    LEFT JOIN [ReportServer].[dbo].[view_JobQ] v ON j.name = v.[Jobb GUID (Job Name)]
    
    OUTER APPLY (
        SELECT TOP 1 run_status, run_date, run_time, message, sql_message_id
        FROM msdb.dbo.sysjobhistory
        WHERE job_id = j.job_id AND step_id = 0
        ORDER BY run_date DESC, run_time DESC
    ) jh
    
    OUTER APPLY (
        SELECT TOP 1 next_run_date, next_run_time
        FROM msdb.dbo.sysjobschedules
        WHERE job_id = j.job_id
    ) js
    
    LEFT JOIN msdb.dbo.sysjobactivity ja ON j.job_id = ja.job_id 
        AND ja.session_id = (SELECT MAX(session_id) FROM msdb.dbo.sysjobactivity)
 
    -- Filtrering av systemjobb
    WHERE (@ShowSystemJobs = 1) 
       OR (
            c.name NOT IN ('Database Maintenance', 'Data Collector') 
            AND j.name NOT LIKE 'sysutility_%'
          )
END