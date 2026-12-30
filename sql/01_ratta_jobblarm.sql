/* ============================================================================
   Rättar e-postlarmen i QLMonitor.
   KÖRS PÅ: PWRSEDWDB01 och SLLBI01 (samma skript på båda).

   Sedan 2026-07-09 returnerar msdb.dbo.usp_GetJobDetails inte instance_id, och då
   hoppar QLMonitor över alla jobblarm. Skriptet lägger till instance_id och
   LastRunMessage. Resten av proceduren är oförändrad.

   Den gamla versionen skrivs ut under Messages/Results innan den ändras. Spara den.
   ============================================================================ */
USE msdb;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
DECLARE @gammal nvarchar(max) = OBJECT_DEFINITION(OBJECT_ID(N'dbo.usp_GetJobDetails'));
DECLARE @ny nvarchar(max) = @gammal;

IF @gammal IS NULL
    PRINT 'Proceduren hittades inte. Inget är ändrat.';
ELSE IF @gammal LIKE N'%jh.instance_id%'
    PRINT 'Redan rättad. Inget är ändrat.';
ELSE IF CHARINDEX(N'CREATE PROCEDURE', @ny) = 0
     OR CHARINDEX(N'SELECT TOP 1 run_status,', @ny) = 0
     OR CHARINDEX(N'jh.message AS ErrorMessage,', @ny) = 0
    PRINT 'Proceduren ser inte ut som väntat. Inget är ändrat.';
ELSE
BEGIN
    SELECT @gammal AS gammal_version_spara_denna;

    SET @ny = STUFF(@ny, CHARINDEX(N'CREATE PROCEDURE', @ny), 16, N'ALTER PROCEDURE');
    SET @ny = REPLACE(@ny, N'SELECT TOP 1 run_status,', N'SELECT TOP 1 instance_id, run_status,');
    SET @ny = REPLACE(@ny, N'jh.message AS ErrorMessage,',
        N'jh.instance_id AS instance_id,
        jh.message AS LastRunMessage,
        jh.message AS ErrorMessage,');
    EXEC sys.sp_executesql @ny;
    PRINT 'Klart: proceduren returnerar nu instance_id och LastRunMessage.';
END
GO
