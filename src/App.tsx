


    
  
          <footer>
            CineStats <span>·</span> Личный киноархив
          </footer>
        </main>
      </div>
      {auth && <Auth close={closeAuth} onMessage={setNotice} />}
      {edit !== undefined && (
        <EntryEditor
          key={edit?.id || 'new'}
          initial={edit ?? undefined}
          defaultStatus={defaultStatus}
          onClose={closeEdit}
          onSave={save}
          onDelete={del}
          existing={entries}
        />
      )}
      {read && <ReadEntry entry={read} onClose={closeRead} />}
      {reset && (
        <Modal title="Сбросить демоданные?" onClose={() => setReset(false)}>
          <p>Все изменения локальной демонстрационной коллекции будут удалены.</p>
          <div className="modal-actions">
            <button className="secondary" onClick={() => setReset(false)}>
              Отмена
            </button>
            <button
              className="danger"
              onClick={() => {
                setGuestEntries(demoEntries)
                setGuestProfile(demoProfile)
                setReset(false)
                setNotice('Демоданные восстановлены.')
              }}
            >
              Сбросить
            </button>
          </div>
        </Modal>
      )}
      {notice && (
        <div className="toast" role="status">
          <div className="toast-dot" /> {notice}
          <button className="icon-button" onClick={() => setNotice('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  )
}

