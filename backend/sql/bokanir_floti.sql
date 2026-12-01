/* =====================================================================
   gts-fleet.app "Bókanir" page: database setup (read only).
   Run in the Azure portal: SQL database Bokanir-08-26 -> Query editor,
   signed in as yourself (admin). Run ONE STEP AT A TIME, top to bottom.
   Make sure the database at the top says Bokanir-08-26, not master.
   Nothing here changes any booking. No password is stored in this file.
   ===================================================================== */


/* ---------------------------------------------------------------------
   STEP 1. Check the column names (changes nothing).
   Copy the result and send it to Claude before running step 2.
   --------------------------------------------------------------------- */
SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'dbo'
  AND TABLE_NAME IN (N'Bokanir', N'Vidskiptav', N'Utibu', N'Bifreiðalisti', N'DriverGuide',
                     N'ExternalDrivers', N'VidStaff', N'Leidarlysing', N'Activity')
ORDER BY TABLE_NAME, ORDINAL_POSITION;


/* ---------------------------------------------------------------------
   STEP 2. The two views the app reads. Run each CREATE VIEW on its own
   (select it, then Run).
   --------------------------------------------------------------------- */
CREATE VIEW dbo.vw_Floti_Bokanir AS
SELECT
    b.BookingID,
    CAST(b.Dags AS date)                                   AS Fra,
    CAST(ISNULL(b.TilDags, b.Dags) AS date)                AS Til,
    DATEDIFF(day, CAST(b.Dags AS date),
             CAST(ISNULL(b.TilDags, b.Dags) AS date)) + 1  AS FjoldiDaga,
    CAST(CASE WHEN b.TilDags > b.Dags THEN 1 ELSE 0 END AS bit) AS ErMargadaga,
    ISNULL(b.ErLeiga, 0)            AS ErLeiga,
    ISNULL(b.Afbokað, 0)            AS Afbokad,
    b.VidID,
    v.Nafn                          AS Vidskiptavinur,
    u.Nafn                          AS Deild,
    b.[Hópnafn]                     AS Hopnafn,
    b.Pax,
    b.BilID,
    bi.Plate                        AS Bilnr,
    b.BilstjoriID,
    CAST(ISNULL(b.ErExternalBilstjori, 0) AS bit) AS ErYtriBilstjori,
    CASE WHEN ISNULL(b.ErExternalBilstjori, 0) = 1 THEN e.Nafn
         WHEN ISNULL(b.BilstjoriID, 0) <> 0 AND d.Nafn <> N'Enginn bílstjóri' THEN d.Nafn END AS Bilstjori,
    CASE WHEN ISNULL(b.ErExternalBilstjori, 0) = 1 THEN e.Simi
         WHEN ISNULL(b.BilstjoriID, 0) <> 0 AND d.Nafn <> N'Enginn bílstjóri' THEN d.Simi END AS BilstjoriSimi,
    ISNULL(b.BillstjStaðfesta, 0)   AS BilstjoriStadfest,
    b.GuideID,
    g.Nafn                          AS Leidsogumadur,
    g.Simi                          AS LeidsogumadurSimi,
    b.TourLeader,
    b.TourLeaderSimi,
    pa.Nafn                         AS PantadAf,
    pa.Simi                         AS PantadAfSimi,
    t.Nafn                          AS Tengilidur,
    t.Simi                          AS TengilidurSimi,
    b.FlugArr, b.Lenda, b.FlugDep, b.Brottf,
    ISNULL(b.WC, 0)                 AS WC,
    ISNULL(b.[4x4], 0)              AS Fjorhjoladrif,
    ISNULL(b.Hjolastoll, 0)         AS Hjolastoll,
    ISNULL(b.Kerra, 0)              AS Kerra,
    CAST(CASE WHEN NULLIF(LTRIM(RTRIM(b.SkyrslaToken)), '') IS NULL THEN 0 ELSE 1 END AS bit) AS SkyrslaHlekkur,
    b.Annad,
    d1.MaetingKl                    AS MaetingKlDagur1,
    d1.Maetingastadur               AS MaetingastadurDagur1
FROM dbo.Bokanir AS b
LEFT JOIN dbo.Vidskiptav      AS v  ON v.VidID        = b.VidID
LEFT JOIN dbo.Utibu           AS u  ON u.BranchID     = b.BranchID
LEFT JOIN dbo.Bifreiðalisti   AS bi ON bi.BilID       = b.BilID
LEFT JOIN dbo.DriverGuide     AS d  ON d.PersonID     = b.BilstjoriID
LEFT JOIN dbo.ExternalDrivers AS e  ON e.ExtrID       = b.ExternalBilstjoriID
LEFT JOIN dbo.DriverGuide     AS g  ON g.PersonID     = b.GuideID
LEFT JOIN dbo.VidStaff        AS pa ON pa.VidStaffID  = b.PantadAfID
LEFT JOIN dbo.VidStaff        AS t  ON t.VidStaffID   = b.VidStaffID
OUTER APPLY (
    SELECT TOP 1
        CONVERT(varchar(5), CAST(L.[Mætingkl] AS time), 108) AS MaetingKl,
        L.[Mætingastaður]                                    AS Maetingastadur
    FROM dbo.Leidarlysing AS L
    WHERE L.BookingID = b.BookingID AND L.DayNr = 1
    ORDER BY L.ItineraryID
) AS d1;
GO

CREATE VIEW dbo.vw_Floti_Dagar AS
SELECT
    L.BookingID,
    L.ItineraryID,
    L.DayNr                                               AS Dagur,
    CAST(L.Datasetning AS date)                           AS Dags,
    CONVERT(varchar(5), CAST(L.[Mætingkl] AS time), 108)  AS MaetingKl,
    L.[Mætingastaður]                                     AS Maetingastadur,
    L.[Staðir]                                            AS Stadir,
    CONVERT(varchar(5), CAST(L.EndTime AS time), 108)     AS Lok,
    L.EstKm,
    L.EstKlst,
    a.Nafn                                                AS Afthreying
FROM dbo.Leidarlysing AS L
LEFT JOIN dbo.Activity AS a ON a.ActivityID = L.ActivityID;
GO


/* ---------------------------------------------------------------------
   STEP 3. The app's own read-only login.
   Replace <PASSWORD> with a long random password (a password manager can
   make one: 24+ characters). Type the same password into Render later.
   Don't send it to anyone, including Claude.
   --------------------------------------------------------------------- */
CREATE USER floti_les WITH PASSWORD = '<PASSWORD>';
GO

GRANT SELECT ON dbo.vw_Floti_Bokanir TO floti_les;
GRANT SELECT ON dbo.vw_Floti_Dagar   TO floti_les;
-- filter lists: names only
GRANT SELECT ON dbo.Vidskiptav    (VidID, Nafn)                                  TO floti_les;
GRANT SELECT ON dbo.DriverGuide   (PersonID, Nafn, ErBilstjori, ErLeidsogumadur) TO floti_les;
GRANT SELECT ON dbo.Bifreiðalisti (BilID, Plate)                                 TO floti_les;
GO
-- No other rights. Do NOT add floti_les to db_datareader or GTS Booking Users.


/* ---------------------------------------------------------------------
   STEP 4. Check that floti_les really is read-only (changes nothing).
   Every column should be 0, except the first two, which should be 1.
   --------------------------------------------------------------------- */
EXECUTE AS USER = 'floti_les';
SELECT
    HAS_PERMS_BY_NAME('dbo.vw_Floti_Bokanir', 'OBJECT', 'SELECT') AS les_bokanir_1,
    HAS_PERMS_BY_NAME('dbo.vw_Floti_Dagar',   'OBJECT', 'SELECT') AS les_daga_1,
    ISNULL(HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'SELECT'), 0) AS les_toflu_0,
    ISNULL(HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'UPDATE'), 0) AS breyta_0,
    ISNULL(HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'INSERT'), 0) AS baeta_vid_0,
    ISNULL(HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'DELETE'), 0) AS eyda_0,
    IS_ROLEMEMBER('db_datareader') AS datareader_0,
    IS_ROLEMEMBER('db_datawriter') AS datawriter_0;
REVERT;
