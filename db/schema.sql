IF DB_ID(N'CineStarDB') IS NULL
    CREATE DATABASE CineStarDB;
GO
USE CineStarDB;
GO

IF OBJECT_ID('dbo.CineStarShowtimes', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CineStarShowtimes (
        ShowtimeId NVARCHAR(50) NOT NULL PRIMARY KEY,
        MovieId INT NULL,
        RoomNo INT NOT NULL,
        ShowDate NVARCHAR(20) NULL,
        StartTime NVARCHAR(10) NULL
    );
END;
GO

IF OBJECT_ID('dbo.CineStarTickets', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CineStarTickets (
        TicketId NVARCHAR(80) NOT NULL PRIMARY KEY,
        ShowtimeId NVARCHAR(50) NOT NULL,
        SeatsJson NVARCHAR(MAX) NOT NULL,
        Total DECIMAL(18,2) NOT NULL DEFAULT 0,
        PaymentMethod NVARCHAR(50) NULL,
        Channel NVARCHAR(30) NULL,
        CustomerName NVARCHAR(200) NULL,
        TicketStatus NVARCHAR(30) NOT NULL,
        PaymentStatus NVARCHAR(50) NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        ExpiresAt DATETIME2 NULL,
        PaidAt DATETIME2 NULL,
        CONSTRAINT FK_CineStarTickets_Showtimes
            FOREIGN KEY (ShowtimeId) REFERENCES dbo.CineStarShowtimes(ShowtimeId)
    );
END;
GO

IF OBJECT_ID('dbo.CineStarSeatLocks', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CineStarSeatLocks (
        ShowtimeId NVARCHAR(50) NOT NULL,
        SeatCode NVARCHAR(10) NOT NULL,
        TicketId NVARCHAR(80) NOT NULL,
        LockStatus NVARCHAR(10) NOT NULL, -- HELD hoặc SOLD
        ExpiresAt DATETIME2 NULL,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_CineStarSeatLocks PRIMARY KEY (ShowtimeId, SeatCode),
        CONSTRAINT FK_CineStarSeatLocks_Showtimes
            FOREIGN KEY (ShowtimeId) REFERENCES dbo.CineStarShowtimes(ShowtimeId),
        CONSTRAINT FK_CineStarSeatLocks_Tickets
            FOREIGN KEY (TicketId) REFERENCES dbo.CineStarTickets(TicketId)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CineStarSeatLocks_ExpiresAt')
    CREATE INDEX IX_CineStarSeatLocks_ExpiresAt ON dbo.CineStarSeatLocks(ExpiresAt);
GO
