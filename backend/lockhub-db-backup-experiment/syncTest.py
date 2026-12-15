# sync.py
import sqlite3
import psycopg2
from dotenv import load_dotenv
import os
from datetime import datetime, timezone

def epoch_ms_to_utc(ms):
    if ms is None:
        return None
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)

load_dotenv()

SQLITE_DB_PATH = os.getenv("SQLITE_DB_PATH")
SB_PASSWORD = os.getenv("SUPABASE_PASSWORD")

sqlite_conn = sqlite3.connect(
    SQLITE_DB_PATH,
    uri=False,
    check_same_thread=False
)
sqlite_conn.row_factory = sqlite3.Row

pg_conn = psycopg2.connect(
    host="aws-1-ap-southeast-2.pooler.supabase.com",
    dbname="postgres",
    user="postgres.gpnbzrsyibthzwwihtih",
    password=SB_PASSWORD,
    port=6543,
    sslmode="require"
)

pg_cur = pg_conn.cursor()

sqlite_cur = sqlite_conn.cursor()

def uploadOperations() :
    sqlite_cur.execute("""
        SELECT
        col_ID,
        col_LOCK_T307,
        col_MAKECARDTIME,
        col_EXPIRATIONTIME,
        col_CREATOR,
        col_OWNER,
        col_STATUS
    FROM tbl_OPERATIONRECORDS_T307
    """)

    rows = sqlite_cur.fetchall()
    print(f"Fetched {len(rows)} rows from SQLite")

    insert_sql = """
    INSERT INTO lockhub."Operations" (
        id,
        room_id,
        issued_at,
        expires_at,
        operator,
        holder,
        status
    )
    VALUES (%s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT (id) DO NOTHING;
    """

    for r in rows:
        pg_cur.execute(insert_sql, (
            r["col_ID"],
            r["col_LOCK_T307"],
            epoch_ms_to_utc(r["col_MAKECARDTIME"]),
            epoch_ms_to_utc(r["col_EXPIRATIONTIME"]),
            r["col_CREATOR"],
            r["col_OWNER"],
            r["col_STATUS"]
        ))

    pg_conn.commit()
    print("Sync complete")
    return
    
def uploadBuildings():
    sqlite_cur.execute("""
    SELECT
        col_SEQID,
        col_NAME
    FROM tbl_BUILDINGS_T307
    """)

    buildings = sqlite_cur.fetchall()

    building_sql = """
    INSERT INTO lockhub."Buildings" (id, name)
    VALUES (%s, %s)
    ON CONFLICT (id) DO NOTHING;
    """

    for r in buildings:
        pg_cur.execute(building_sql, (
            r["col_SEQID"],
            r["col_NAME"]
        ))

    pg_conn.commit()
    print(f"Synced {len(buildings)} buildings")
    return

def uploadFloors():
    sqlite_cur.execute("""
    SELECT
        col_SEQID,
        col_OWNER,
        col_NAME
    FROM tbl_FLOORS_T307
    """)

    floors = sqlite_cur.fetchall()

    floor_sql = """
    INSERT INTO lockhub."Floors" (id, building_id, name)
    VALUES (%s, %s, %s)
    ON CONFLICT (id) DO NOTHING;
    """

    for r in floors:
        pg_cur.execute(floor_sql, (
            r["col_SEQID"],
            r["col_OWNER"],
            r["col_NAME"]
        ))

    pg_conn.commit()
    print(f"Synced {len(floors)} floors")
    return

def uploadRooms():
    sqlite_cur.execute("""
    SELECT
        col_ID,
        col_NAME,
        col_OWNER,
        col_ROOMTYPE,
        col_MAXNUMOFMATES,
        col_STATE
    FROM tbl_LOCKS_T307
    """)

    rooms = sqlite_cur.fetchall()

    rooms_sql = """
    INSERT INTO lockhub."Rooms" (id, name, building_id, floor_id, room_type, max_cards, state)
    VALUES (%s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT (id) DO NOTHING;
    """

    for r in rooms:
        pg_cur.execute(rooms_sql, (
            r["col_ID"],
            r["col_NAME"],
            1,
            r["col_OWNER"],
            r["col_ROOMTYPE"],
            r["col_MAXNUMOFMATES"],
            r["col_STATE"]
        ))

    pg_conn.commit()
    print(f"Synced {len(rooms)} rooms")
    return

def uploadOperators():
    sqlite_cur.execute("""
    SELECT
        col_ID,
        col_NAME
    FROM tbl_USERS
    """)

    operators = sqlite_cur.fetchall()

    operators_sql = """
    INSERT INTO lockhub."Operators" (id, username)
    VALUES (%s, %s)
    ON CONFLICT (id) DO NOTHING;
    """

    for r in operators:
        pg_cur.execute(operators_sql, (
            r["col_ID"],
            r["col_NAME"]
        ))

    pg_conn.commit()
    print(f"Synced {len(operators)} operators")
    return

uploadOperations()